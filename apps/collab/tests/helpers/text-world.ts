import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Server } from '@hocuspocus/server';
import { ContentId, Document, DocumentId, FileNode, FileNodeId, FileNodeType, FilePath, MimeType, ProjectId, YjsStateId } from '@asciidocollab/domain';
import type { DocumentRepository, FileNodeRepository, LiveDocumentKey } from '@asciidocollab/domain';
import { DatabaseContentionError, FilesystemProjectFileStore, FilesystemYjsStateStore } from '@asciidocollab/infrastructure';
import { PersistenceExtension } from '../../src/extensions/persistence';
import { destroyFailedLoads } from '../../src/failed-loads';
import { UnloadGuardExtension } from '../../src/extensions/unload-guard';
import { CurrentTexts, type TextNow } from '../../src/read-texts';
import { roomNameOf } from '../../src/yjs-live-document-gateway';

const unused = async () => { throw new Error('not used here'); };

/** A project with many documents on a real disk, a server that opens them, and a reader of their texts. */
export async function textWorld() {
  const storageRoot = await mkdtemp(path.join(tmpdir(), 'texts-'));
  const projectId = ProjectId.create(randomUUID());
  const rootId = FileNodeId.create(randomUUID());
  const root = new FileNode(rootId, projectId, null, 'root', FileNodeType.create('folder'), FilePath.create('/'));
  const known = new Map<string, { node: FileNode; document: Document }>();
  const all = () => [...known.values()];
  const nodeAt = (id: FileNodeId, at: string) => new FileNode(id, projectId, rootId, at.split('/').at(-1)!, FileNodeType.create('file'), FilePath.create(at));
  // Long after everything was written, unless a test says otherwise.
  const clock = { ahead: 60_000, now: () => Date.now() + clock.ahead };
  /** A rename that holds all files, and how long each reader was ready to wait for it. */
  const moving: { isGoing: boolean; error: Error; readonly waits: (number | undefined)[] } = { isGoing: false, error: new DatabaseContentionError(), waits: [] };
  const documents: DocumentRepository = {
    findById: unused, findByFileNodeId: unused, save: unused, replaceIfContentId: unused, delete: unused, deleteMany: unused,
    findByFileNodeIds: async (ids) => all().map(({ document }) => document).filter(({ fileNodeId }) => ids.some((id) => id.equals(fileNodeId))),
    findByYjsStateId: async (id) => known.get(id.value)?.document ?? null,
  };
  const fileNodes: FileNodeRepository = {
    findByParentId: unused, save: unused, add: unused, relocate: unused, move: unused, delete: unused, deleteWithFiles: unused,
    findById: async (id) => all().find(({ node }) => node.id.equals(id))?.node ?? null,
    findByProjectId: async (id) => (id.equals(projectId) ? [root, ...all().map(({ node }) => node)] : []),
    whileInPlace: async (id, work, waitMs) => {
      if (moving.isGoing) {
        moving.waits.push(waitMs);
        clock.ahead += waitMs ?? 10_000;
        throw moving.error;
      }
      const found = all().find(({ node }) => node.id.equals(id));
      return found ? { value: await work(found.node.path) } : null;
    },
  };
  const states = new FilesystemYjsStateStore(storageRoot);
  const files = new FilesystemProjectFileStore(storageRoot);
  const git = { isAtWork: false };
  const persistence = new PersistenceExtension(states, files, documents, fileNodes, { isChangingContent: async () => git.isAtWork });
  const server = new Server({ port: 0, debounce: 1, maxDebounce: 5, extensions: [new UnloadGuardExtension(), persistence] });
  destroyFailedLoads(server.hocuspocus);
  const logger = { error: jest.fn() };
  const makeTexts = () => new CurrentTexts({ hocuspocus: server.hocuspocus, states, files, documents, fileNodes, persistence, logger, now: () => clock.now() });
  const texts = makeTexts();
  return {
    projectId, server, states, files, persistence, git, clock, moving, logger, texts, makeTexts,
    /** Adds a document nobody has opened yet. */
    async add(at: string, text: string): Promise<LiveDocumentKey> {
      const id = FileNodeId.create(randomUUID());
      const yjsStateId = YjsStateId.create(randomUUID());
      const document = new Document(DocumentId.create(randomUUID()), id, ContentId.create(randomUUID()), yjsStateId, MimeType.create('text/asciidoc'));
      known.set(yjsStateId.value, { node: nodeAt(id, at), document });
      await files.write(projectId, FilePath.create(at), Buffer.from(text, 'utf8'));
      return { projectId, yjsStateId };
    },
    /** Points a document at another path, as a rename does. */
    point(document: LiveDocumentKey, at: string) {
      const found = known.get(document.yjsStateId.value)!;
      known.set(document.yjsStateId.value, { ...found, node: nodeAt(found.node.id, at) });
    },
    forget(document: LiveDocumentKey) {
      known.delete(document.yjsStateId.value);
    },
    /** Opens a room; what comes back types into it and closes it again. */
    async open(document: LiveDocumentKey) {
      const session = await server.hocuspocus.openDirectConnection(roomNameOf(document));
      return {
        async type(text: string) {
          await session.transact((live) => live.getText('codemirror').insert(0, text));
        },
        async text() {
          let found = '';
          await session.transact((live) => { found = live.getText('codemirror').toString(); });
          return found;
        },
        close: () => session.disconnect(),
      };
    },
    /** Puts the text of one document at its start, as a person does who then leaves. */
    async edit(document: LiveDocumentKey, text: string) {
      const room = await this.open(document);
      await room.type(text);
      await room.close();
    },
    /** What the reader says of one document. */
    async ask(document: LiveDocumentKey, have: string | null = null, from = texts): Promise<TextNow | undefined> {
      const read = await from.read(projectId, [{ document, have }]);
      return read.get(document.yjsStateId.value);
    },
    async cleanup() {
      await server.destroy();
      await rm(storageRoot, { recursive: true, force: true });
    },
  };
}
