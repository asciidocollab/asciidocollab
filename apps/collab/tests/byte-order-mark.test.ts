import {
  AgentGrantId,
  ApplyAnchoredEditsUseCase,
  FileNodeId,
  FilePath,
  ReadVersionedDocumentUseCase,
  RecordRevisionUseCase,
  UserId,
  textVersion,
} from '@asciidocollab/domain';
import { InMemoryRegionClaimStore, InMemoryRevisionJournalStore } from '@asciidocollab/infrastructure';
import pino from 'pino';
import { AgentPresenceExtension, AwarenessAgentPresencePublisher } from '../src/agent-presence';
import { applyEditsToDocument, readDocumentContent, replaceDocumentContent } from '../src/apply-edits';
import { RevisionRecorderExtension } from '../src/extensions/revision-recorder';
import { YjsLiveDocumentGateway } from '../src/yjs-live-document-gateway';
import { fileStays } from './helpers/file-stays';
import { persistedDocumentFixture } from './helpers/persisted-document';
import { stateOfEarlierServer } from './helpers/state-of-earlier-server';
import { waitUntil } from './helpers/wait-until';

const INTRO = FilePath.create('/intro.adoc');
const MARKED = '\uFEFF= Guide\n\nText\n';

type Fixture = Awaited<ReturnType<typeof persistedDocumentFixture>>;

let project: Fixture;
const writeFile = (content: string) => project.fileStore.write(project.projectId, INTRO, Buffer.from(content, 'utf8'));
const ids = () => ({ projectId: project.projectId.value, yjsStateId: project.yjsStateId.value });

beforeEach(async () => {
  project = await persistedDocumentFixture();
  await writeFile(MARKED);
});
afterEach(() => project.cleanup());

/** Saves the document as an earlier server did, with what was typed since. */
const save = (typed = '') => project.yjsStateStore.save(project.projectId, project.yjsStateId, stateOfEarlierServer(MARKED, typed));

/** Opens the document, types at its start, and closes it; returns what the editor showed first. */
async function typeAtStart(typed: string): Promise<string> {
  const editor = await project.server.hocuspocus.openDirectConnection(project.roomName);
  let shown = '';
  try {
    await editor.transact((document) => {
      const text = document.getText('codemirror');
      shown = text.toString();
      text.insert(0, typed);
    });
  } finally {
    await editor.disconnect();
  }
  return shown;
}

describe('a document whose file starts with a byte order mark', () => {
  it('has a text without it, and leaves it at the start of the file', async () => {
    expect(await typeAtStart('// new\n')).toBe('= Guide\n\nText\n');
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFF// new\n= Guide\n\nText\n');
  });

  it('gives the mark back also when the file is gone', async () => {
    await typeAtStart('a');
    await project.fileStore.remove(project.projectId, INTRO);
    await typeAtStart('b');
    // It may be on its way back, so it is not made anew at once.
    const clock = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 6000);
    await waitUntil(() => !project.persistence.isHeld(project.roomName));
    clock.mockRestore();
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFFba= Guide\n\nText\n');
  });

  it('takes edits at the places of the text without it', async () => {
    const edits = [{ from: 0, to: 1, insert: '#' }];
    const made = await applyEditsToDocument(project.server.hocuspocus, { ...ids(), baseVersion: textVersion('= Guide\n\nText\n'), edits });
    expect(made).toEqual({ kind: 'applied', leftOut: 0 });
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFF# Guide\n\nText\n');
  });

  it('lands what git brings in, and follows git when it takes the mark away', async () => {
    await typeAtStart('// new\n');
    const before = await project.fileText('/intro.adoc');
    const content = '// new\n= Guide\n\nFrom git\n';
    await writeFile(content);
    await replaceDocumentContent(project.server.hocuspocus, { ...ids(), content, base: before ?? undefined }, project.persistence);
    expect(await project.persistedText()).toBe(content);
    expect(await project.fileText('/intro.adoc')).toBe(content);
  });
});

describe('a document that an earlier server saved with the mark in its text', () => {
  it('loses it there when the room is opened, and keeps it in the file', async () => {
    await save('typed\n');
    expect(await typeAtStart('a')).toBe('= Guide\n\nText\ntyped\n');
    expect(await project.persistedText()).toBe('a= Guide\n\nText\ntyped\n');
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFFa= Guide\n\nText\ntyped\n');
  });

  it('takes in a file saved some other way since without repeating a line', async () => {
    await save();
    await writeFile('\uFEFF= Guide\n\nAnother text\n');
    expect(await typeAtStart('a')).toBe('= Guide\n\nAnother text\n');
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFFa= Guide\n\nAnother text\n');
  });

  it('is read by the API as the file will hold it, with one mark', async () => {
    await save('typed\n');
    const text = await readDocumentContent(project.server.hocuspocus, project.yjsStateStore, ids(), project.persistence);
    expect(text).toBe(`${MARKED}typed\n`);
  });
});

describe('an assistant and a document that an earlier server saved with the mark in its text', () => {
  const clock = { now: () => new Date() };

  /** The same document on a server that journals its changes, with what an assistant does there. */
  async function assistantWorld() {
    await project.cleanup();
    const journal = new InMemoryRevisionJournalStore();
    const recorder = new RevisionRecorderExtension({ recordRevision: new RecordRevisionUseCase(journal, clock), logger: pino({ level: 'silent' }) });
    const publisher: AwarenessAgentPresencePublisher = new AwarenessAgentPresencePublisher(() => project.server.hocuspocus);
    project = await persistedDocumentFixture(undefined, undefined, [recorder, new AgentPresenceExtension(publisher)]);
    await writeFile(MARKED);
    await save();
    const gateway = new YjsLiveDocumentGateway(project.server.hocuspocus, project.yjsStateStore, fileStays('/intro.adoc'), project.persistence);
    const document = { projectId: project.projectId, yjsStateId: project.yjsStateId };
    const deps = { journal, gateway, clock, publisher, claims: new InMemoryRegionClaimStore() };
    return {
      async read() {
        const read = await new ReadVersionedDocumentUseCase(deps).execute(document);
        if (!read.success) throw read.error;
        return read.value;
      },
      async replaceLine(line: number, expected: string, replacement: string, baseVersion: number) {
        return new ApplyAnchoredEditsUseCase(deps).execute({
          document,
          file: { id: FileNodeId.create('22222222-e29b-41d4-a716-446655440222'), path: INTRO },
          baseVersion,
          mode: 'atomic',
          deletionThreshold: null,
          hold: false,
          approved: false,
          attribution: {
            userId: UserId.create('550e8400-e29b-41d4-a716-446655440001'),
            grantId: AgentGrantId.create('550e8400-e29b-41d4-a716-446655440002'),
            agentName: 'Claude',
          },
          edits: [{ anchor: { kind: 'lines', from: line, to: line }, expected, replacement }],
          deadline: new Date(Date.now() + 60_000),
        });
      },
    };
  }

  it('reads it without the mark while it is closed, and can change its first line', async () => {
    const assistant = await assistantWorld();
    const { content, version } = await assistant.read();
    expect(content).toBe('= Guide\n\nText\n');
    const changed = await assistant.replaceLine(1, '= Guide', '= Manual', version);
    expect(changed).toMatchObject({ success: true, value: { kind: 'evaluated', outcomes: [{ status: 'applied' }] } });
    expect(await project.fileText('/intro.adoc')).toBe('\uFEFF= Manual\n\nText\n');
  });

  it('has the version it read while the document was closed once somebody opens it', async () => {
    const assistant = await assistantWorld();
    const closed = await assistant.read();
    const editor = await project.server.hocuspocus.openDirectConnection(project.roomName);
    try {
      expect(await assistant.read()).toEqual(closed);
    } finally {
      await editor.disconnect();
    }
  });
});
