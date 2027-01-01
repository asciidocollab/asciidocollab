import pino from 'pino';
import * as Y from 'yjs';
import type { DirectConnection, Document, Hocuspocus } from '@hocuspocus/server';
import { CollaborativeDocumentUnavailableError, UserId } from '@asciidocollab/domain';
import { COLLAB_TEXT_NAME, packRelativePositionPair } from '@asciidocollab/shared';
import type {
  ChangeAttribution,
  FileAtPath,
  FileNodeRepository,
  FilePath,
  FollowingRange,
  LiveDocumentGateway,
  LiveDocumentKey,
  LivePerson,
  LiveRange,
  LiveTextDocument,
  YjsStateStore,
} from '@asciidocollab/domain';
import { offsetOfPosition, resolveAnchorRange } from './anchor-positions.js';
import type { FileTexts } from './apply-edits.js';
import { dropByteOrderMark } from './file-digest.js';
import { COLLAB_LOG_REDACT_PATHS } from './log-redaction.js';

const defaultLogger = pino({ redact: [...COLLAB_LOG_REDACT_PATHS] });

/**
 * Key of the direct-connection context that carries who a change is attributed to; the revision
 * recorder reads it off the transaction origin.
 */
export const LIVE_ATTRIBUTION_CONTEXT_KEY = 'liveAttribution';

/**
 * Names a document's room.
 *
 * @param document - The live document.
 * @returns `<projectId>/<yjsStateId>`.
 */
export function roomNameOf(document: LiveDocumentKey): string {
  return `${document.projectId.value}/${document.yjsStateId.value}`;
}

/**
 * Finds the cursor a browser publishes over awareness, which may say anything.
 *
 * @param state - The awareness state of one browser window.
 * @param document - The document it is in.
 * @returns The offset of the cursor, or null when it is not in the text.
 */
function cursorOf(state: Record<string, unknown> | undefined, document: Document): number | null {
  const cursor: unknown = state?.cursor;
  if (typeof cursor !== 'object' || cursor === null || !('head' in cursor)) return null;
  try {
    return offsetOfPosition(Y.createRelativePositionFromJSON(cursor.head), document);
  } catch {
    return null;
  }
}

/** The live text of one Y.Doc inside one transaction (or one read). */
class YjsLiveText implements LiveTextDocument {
  private readonly ytext: Y.Text;

  /**
   * @param document - The document worked on.
   * @param writable - False for a read, which may not replace.
   */
  constructor(
    private readonly document: Y.Doc,
    private readonly writable: boolean,
  ) {
    this.ytext = document.getText(COLLAB_TEXT_NAME);
  }

  text(): string {
    return this.ytext.toString();
  }

  resolve(anchor: FollowingRange): LiveRange | null {
    return resolveAnchorRange(anchor, this.document);
  }

  anchorFor(range: LiveRange): FollowingRange {
    return packRelativePositionPair(
      Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(this.ytext, range.from)),
      Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(this.ytext, range.to, -1)),
    );
  }

  replace(range: LiveRange, insert: string): void {
    if (!this.writable) throw new Error('A read may not change the document');
    if (range.to > range.from) this.ytext.delete(range.from, range.to - range.from);
    if (insert !== '') this.ytext.insert(range.from, insert);
  }
}

/**
 * The live documents of this collaboration server, behind the domain's `LiveDocumentGateway`; the only
 * Yjs-aware piece of the live side. `exclusive` is a promise queue per document. A write runs in one
 * Yjs transaction on a direct connection whose context carries the attribution, so the revision recorder
 * journals it as one change of that author; a dormant room is loaded for it and written back after. A read
 * of a loaded room reads the live document; a read of a dormant room decodes its saved state without
 * loading it (the same items, so anchors made there resolve once it is loaded), and loads it only when it
 * has never been saved, or when its file was saved since, which the load takes in.
 */
export class YjsLiveDocumentGateway implements LiveDocumentGateway {
  private readonly queues = new Map<string, Promise<void>>();

  /**
   * @param hocuspocus - The server owning the live documents.
   * @param yjsStateStore - Saved states, read for a dormant room.
   * @param fileNodes - Keeps a file where it is while a change that depends on its path is made.
   * @param files - Tells whether a saved state still matches its file; a state the file moved on from is
   *   loaded instead, which brings the file's text into it. Left out where no file backs a document.
   * @param logger - Hears of a room that could not be left properly, which fails no edit.
   */
  constructor(
    private readonly hocuspocus: Pick<Hocuspocus, 'openDirectConnection' | 'documents'>,
    private readonly yjsStateStore: Pick<YjsStateStore, 'load'>,
    private readonly fileNodes: Pick<FileNodeRepository, 'whileInPlace'>,
    private readonly files?: Pick<FileTexts, 'matchesFile'>,
    private readonly logger: Pick<pino.Logger, 'error'> = defaultLogger,
  ) {}

  /**
   * Runs work alone on a document.
   *
   * @param document - Document whose queue the work joins.
   * @param work - Asynchronous work that must not overlap other exclusive work on the document.
   * @returns What the work returns.
   * @throws {Error} Whatever the work throws.
   */
  async exclusive<T>(document: LiveDocumentKey, work: () => Promise<T>): Promise<T> {
    const key = roomNameOf(document);
    const previous = this.queues.get(key) ?? Promise.resolve();
    const run = previous.then(work);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(key, settled);
    try {
      return await run;
    } finally {
      if (this.queues.get(key) === settled) this.queues.delete(key);
    }
  }

  /**
   * Runs synchronous work on the live text: a write as one Yjs transaction, a read without one.
   *
   * @param document - Document worked on; a dormant one is read from its saved state or loaded.
   * @param attribution - Who the change is attributed to, or null for a read.
   * @param work - The work on the text.
   * @returns What the work returns.
   * @throws {CollaborativeDocumentUnavailableError} When the room cannot be loaded.
   * @throws {Error} Whatever the work throws, or a failure after it.
   */
  async transact<T>(document: LiveDocumentKey, attribution: ChangeAttribution | null, work: (live: LiveTextDocument) => T): Promise<T> {
    const name = roomNameOf(document);
    if (attribution === null) {
      const loaded = this.hocuspocus.documents.get(name);
      if (loaded !== undefined) return work(new YjsLiveText(loaded, false));
      const state = await this.yjsStateStore.load(document.projectId, document.yjsStateId);
      if (state !== null) {
        const saved = new Y.Doc();
        try {
          Y.applyUpdate(saved, state);
          // A file saved since the state last saw it is newer; loading the room takes it in.
          if (this.files === undefined || (await this.files.matchesFile(name, saved))) {
            dropByteOrderMark(saved);
            return work(new YjsLiveText(saved, false));
          }
        } finally {
          saved.destroy();
        }
      }
    }
    return this.inRoom(document, attribution, (run) => run(work));
  }

  /**
   * Makes a change while the document's file is at a path. The room is loaded before the file is held and written back
   * after, because both query the database.
   *
   * @param document - Document worked on.
   * @param attribution - Who the change is attributed to.
   * @param file - The file and where it has to be.
   * @param deadline - Until when to wait for the file to be held.
   * @param work - The work on the text.
   * @returns What the work returns; null, without running it, when the file is elsewhere or gone.
   * @throws {CollaborativeDocumentUnavailableError} When the room cannot be loaded or the file not be held.
   * @throws {Error} Whatever the work throws, or a failure after it.
   */
  async transactAt<T>(
    document: LiveDocumentKey,
    attribution: ChangeAttribution,
    file: FileAtPath,
    deadline: Date,
    work: (live: LiveTextDocument) => T,
  ): Promise<{ readonly value: T } | null> {
    return this.inRoom(document, attribution, async (run) => {
      const change = async (path: FilePath) => (path.equals(file.path) ? { value: await run(work) } : null);
      const held = await this.fileNodes.whileInPlace(file.id, change, Math.max(0, deadline.getTime() - Date.now()));
      return held === null ? null : held.value;
    });
  }

  /**
   * Opens a room, loading a dormant one, for work that gets a way to run one transaction in it; closes it after.
   * Whatever fails before that transaction began changed nothing, and is told apart from a failure after it.
   */
  private async inRoom<T>(
    document: LiveDocumentKey,
    attribution: ChangeAttribution | null,
    work: (run: <R>(change: (live: LiveTextDocument) => R) => Promise<R>) => Promise<T>,
  ): Promise<T> {
    let hasBegun = false;
    const run = async <R>(connection: DirectConnection, change: (live: LiveTextDocument) => R): Promise<R> => {
      const results: R[] = [];
      await connection.transact((live) => {
        hasBegun = true;
        results.push(change(new YjsLiveText(live, attribution !== null)));
      });
      if (results.length !== 1) throw new Error('The transaction did not run');
      return results[0];
    };
    try {
      const connection = await this.hocuspocus.openDirectConnection(roomNameOf(document), { [LIVE_ATTRIBUTION_CONTEXT_KEY]: attribution });
      try {
        return await work((change) => run(connection, change));
      } finally {
        await this.leave(connection, hasBegun);
      }
    } catch (error) {
      throw hasBegun ? error : new CollaborativeDocumentUnavailableError({ cause: error });
    }
  }

  /**
   * Closes a connection to a room, which writes a changed document back first. When nothing was changed nobody waits
   * for that: leaving a room empty writes it back too, and may wait for the very file that could not be held.
   */
  private async leave(connection: DirectConnection, hasChanged: boolean): Promise<void> {
    if (hasChanged) return connection.disconnect();
    connection.disconnect({ unloadImmediately: false }).catch((error: unknown) => {
      this.logger.error({ err: error }, 'Leaving a document that was not changed failed');
    });
  }

  /**
   * Tells whether a room is loaded.
   *
   * @param document - Document whose room is looked up.
   * @returns True while the room is in memory.
   * @throws {Error} Never in practice.
   */
  async isLoaded(document: LiveDocumentKey): Promise<boolean> {
    return this.hocuspocus.documents.has(roomNameOf(document));
  }

  /**
   * Lists who has a room open. Who somebody is comes from the signed-in connection, never from what the
   * browser says of itself; only where the cursor is does.
   *
   * @param document - Document whose room is looked at.
   * @returns Each person once, with the cursor of the first of their windows that has one.
   * @throws {Error} Never in practice.
   */
  async people(document: LiveDocumentKey): Promise<readonly LivePerson[]> {
    const room = this.hocuspocus.documents.get(roomNameOf(document));
    const people = new Map<string, LivePerson>();
    for (const connection of room?.getConnections() ?? []) {
      const { userId }: { userId?: unknown } = connection.context ?? {};
      if (room === undefined || typeof userId !== 'string') continue;
      const cursors = [...room.getClients(connection)].map((client) => cursorOf(room.awareness.getStates().get(client), room));
      const cursor = people.get(userId)?.cursor ?? cursors.find((offset) => offset !== null) ?? null;
      people.set(userId, { userId: UserId.create(userId), cursor });
    }
    return [...people.values()];
  }
}
