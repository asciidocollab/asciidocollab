import type { Server } from '@hocuspocus/server';
import { CollaborativeDocumentUnavailableError, FilePath, UserId, type FileNodeRepository } from '@asciidocollab/domain';
import { DatabaseContentionError } from '@asciidocollab/infrastructure';
import { applyEditsToDocument, replaceDocumentContent } from '../src/apply-edits';
import { createCollabServer } from '../src/server';
import { YjsLiveDocumentGateway } from '../src/yjs-live-document-gateway';
import { editInSession, persistedDocumentFixture } from './helpers/persisted-document';

const PATH = FilePath.create('/intro.adoc');
const AGENT = { userId: UserId.create('550e8400-e29b-41d4-a716-446655440001'), grantId: null, agentName: null };

let fixture: Awaited<ReturnType<typeof persistedDocumentFixture>>;
beforeEach(async () => {
  fixture = await persistedDocumentFixture();
});
afterEach(() => fixture.cleanup());

const room = () => ({ projectId: fixture.projectId.value, yjsStateId: fixture.yjsStateId.value });
const key = () => ({ projectId: fixture.projectId, yjsStateId: fixture.yjsStateId });
const gateway = () => new YjsLiveDocumentGateway(fixture.server.hocuspocus, fixture.yjsStateStore, fixture.fileNodeRepository, fixture.persistence);
const replaceText = (change: { content: string; saved?: true; base?: string }) =>
  replaceDocumentContent(fixture.server.hocuspocus, { ...room(), ...change }, fixture.persistence);

describe('a recorded document with neither a state nor a file', () => {
  beforeEach(() => fixture.fileStore.remove(fixture.projectId, PATH));

  it.each<[string, () => Promise<unknown>]>([
    ['a page', () => editInSession(fixture.server, fixture.roomName, () => undefined)],
    ['a save of the whole text', () => replaceText({ content: 'new', saved: true })],
    ['a git landing whose file is not there', () => replaceText({ content: 'new', base: 'old' })],
    ['an edit of the API', () => applyEditsToDocument(fixture.server.hocuspocus, { ...room(), baseVersion: 'v', edits: [] })],
    ['a look of an assistant', () => gateway().transact(key(), null, (live) => live.text())],
    ['an edit of an assistant', () => gateway().transact(key(), AGENT, (live) => live.replace({ from: 0, to: 0 }, 'new'))],
  ])('is not opened by %s, which writes nothing', async (_who, open) => {
    const before = await fixture.onDisk();

    const refused = await open().catch((error: unknown) => error);

    expect(String(refused instanceof CollaborativeDocumentUnavailableError ? refused.cause : refused)).toContain('is not in the storage');
    expect(await fixture.onDisk()).toEqual(before);
    expect(fixture.server.hocuspocus.documents.size).toBe(0);
  });

  it('is opened with its text once that is back', async () => {
    await expect(editInSession(fixture.server, fixture.roomName, () => undefined)).rejects.toThrow('is not in the storage');
    await fixture.fileStore.write(fixture.projectId, PATH, Buffer.from('back again'));
    let opened = '';
    await editInSession(fixture.server, fixture.roomName, (text) => { opened = text.toString(); });
    expect(opened).toBe('back again');
  });

  it('takes a git landing that brought the file', async () => {
    await fixture.fileStore.write(fixture.projectId, PATH, Buffer.from('from git'));
    await replaceDocumentContent(fixture.server.hocuspocus, { ...room(), content: 'from git', base: 'old' }, fixture.persistence);
    expect(await fixture.persistedText()).toBe('from git');
  });
});

it('tells the API that nothing was changed when a room can not be opened for its change', async () => {
  await fixture.fileStore.remove(fixture.projectId, PATH);
  await expect(replaceDocumentContent(fixture.server.hocuspocus, { ...room(), content: 'new', saved: true }, fixture.persistence))
    .rejects.toThrow(CollaborativeDocumentUnavailableError);
});

describe('an edit of an assistant whose file another holds', () => {
  const DEADLINE_MS = 5000;
  let server: Server;
  let waits: number[];
  let letGo: () => void;
  let onClose: () => void;

  beforeEach(async () => {
    letGo = () => undefined;
    onClose = () => undefined;
    const sessions = {
      onRoomOpen: async () => ({ success: true as const, value: undefined }),
      onRoomClose: async () => { onClose(); return { success: true as const, value: undefined }; },
    };
    const settings = { get: async () => null, set: async () => undefined };
    server = await createCollabServer({ port: 0 }, [fixture.persistence], settings, sessions, fixture.documentRepository);
  });
  afterEach(async () => {
    letGo();
    await server.destroy();
  });

  /** The first wait for the file ends without it, as the edit's does at its deadline; the later ones last until it is let go. */
  const holdFile = (): void => {
    waits = [];
    const { whileInPlace: whenFree } = fixture.fileNodeRepository;
    const held = new Promise<void>((resolve) => {
      letGo = () => { fixture.fileNodeRepository.whileInPlace = whenFree; resolve(); };
    });
    const whileInPlace: FileNodeRepository['whileInPlace'] = async (id, work, waitMs) => {
      waits.push(waitMs ?? Number.POSITIVE_INFINITY);
      if (waits.length === 1) throw new DatabaseContentionError();
      await held;
      return whenFree(id, work, waitMs);
    };
    fixture.fileNodeRepository.whileInPlace = whileInPlace;
  };
  const edit = () => new YjsLiveDocumentGateway(server.hocuspocus, fixture.yjsStateStore, fixture.fileNodeRepository, fixture.persistence)
    .transactAt(key(), AGENT, { id: fixture.fileNodeId, path: PATH }, new Date(Date.now() + DEADLINE_MS), () => 'done');

  it.each([['opened before', true], ['never opened', false]])('is refused after its one wait, within its deadline, in a document that was %s', async (_when, isSaved) => {
    if (isSaved) await editInSession(server, fixture.roomName, (text) => text.insert(0, 'text'));
    holdFile();
    // An answer that waited for the write-back as well would not come, as the file is not let go.
    await expect(edit()).rejects.toThrow(CollaborativeDocumentUnavailableError);
    expect(waits[0]).toBeLessThanOrEqual(DEADLINE_MS);
  });

  it.each<[string, () => Promise<void>]>([
    ['afterwards', async () => undefined],
    ['also when the server stops meanwhile', async () => { const stopped = server.destroy(); letGo(); await stopped; }],
  ])('has the session row of the empty room closed %s', async (_when, next) => {
    await editInSession(server, fixture.roomName, (text) => text.insert(0, 'text'));
    holdFile();
    const sessionClosed = new Promise<void>((resolve) => { onClose = resolve; });
    await expect(edit()).rejects.toThrow(CollaborativeDocumentUnavailableError);
    await next();
    letGo();
    await sessionClosed;
  });
});
