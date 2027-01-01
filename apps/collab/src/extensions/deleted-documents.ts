import type { connectedPayload, Extension, Hocuspocus } from '@hocuspocus/server';
import { ProjectId, YjsStateId, type DocumentRepository, type FileNodeRepository } from '@asciidocollab/domain';
import { COLLAB_FILE_DELETED, isPresenceRoom, parseContentRoom } from '@asciidocollab/shared';
import type { Logger } from 'pino';
import { PROJECT_DELETED, type ProjectRooms } from './deleted-projects.js';

/** How a session ends whose file was deleted; the browser shows the reason and stays away. */
const FILE_DELETED = { code: 1008, reason: COLLAB_FILE_DELETED };

/**
 * How long a document somebody joined has to be gone before they are sent away, in ms: the demo project is deleted and
 * built again under the same ids, and a session that ends for a deleted file does not come back by itself.
 */
const LOOK_AGAIN_MS = 10_000;

/** Ends the sessions of documents that no longer exist. */
export interface DocumentRooms {
  /**
   * Looks which open rooms have no document any more.
   *
   * @param projectId - Whose rooms to look at; those of every project when left out.
   * @returns Their names. A room whose document could not be looked up is left out.
   */
  findDeleted(projectId?: string): Promise<readonly string[]>;
  /**
   * Disconnects everyone from rooms whose documents are deleted.
   *
   * @param roomNames - The rooms.
   * @returns How many connections were ended.
   */
  end(roomNames: readonly string[]): Promise<number>;
}

/** What is asked about a room before anybody is sent away from it. */
export interface DeletedDocumentsDependencies {
  /** Gives the server that owns the rooms; asked when needed, as the server is built after this. */
  hocuspocus: () => Pick<Hocuspocus, 'documents'>;
  /** Tells whether a room still has its document. */
  documentRepo: Pick<DocumentRepository, 'findByYjsStateId'>;
  /** Tells whether the project is there: each one has at least its root folder. */
  fileNodeRepo: Pick<FileNodeRepository, 'findByProjectId'>;
  /** Ends the sessions of a project that turns out to be deleted as a whole. */
  projectRooms: ProjectRooms;
  /** Told of lookups that fail. */
  logger: Pick<Logger, 'error'>;
  /** Passes the time between two looks at a document somebody joined; left out, ten seconds that keep no process alive. */
  pause?: () => Promise<void>;
}

/**
 * Closes the rooms of documents that were deleted. Whoever is in one could otherwise type on, and have it
 * acknowledged, though nothing saves it. The records decide, not the caller, so a request that is late or made
 * twice ends nothing that is still there. A lookup that fails counts as "still there".
 *
 * A connection still being set up belongs to no room yet. So the document is looked up once more when it is made:
 * a deletion before that is seen here, and one after it finds the connection in its room. What is seen here ends that
 * connection only, and only when the document is still gone a while later.
 */
export class DeletedDocumentsExtension implements Extension, DocumentRooms {
  /** @param dependencies - The rooms, the records, and the log. */
  constructor(private readonly dependencies: DeletedDocumentsDependencies) {}

  /**
   * Looks which open rooms have no document any more.
   *
   * @param projectId - Whose rooms to look at; those of every project when left out.
   * @returns Their names.
   * @throws {Error} Never.
   */
  async findDeleted(projectId?: string): Promise<readonly string[]> {
    const deleted: string[] = [];
    for (const name of this.dependencies.hocuspocus().documents.keys()) {
      const isLookedAt = projectId === undefined || documentOf(name)?.projectId === projectId;
      if (isLookedAt && (await this.isDeleted(name))) deleted.push(name);
    }
    return deleted;
  }

  /**
   * Disconnects everyone from rooms whose documents are deleted, and from the whole project when that is gone too.
   *
   * @param roomNames - The rooms.
   * @returns How many connections were ended.
   * @throws {Error} Never.
   */
  async end(roomNames: readonly string[]): Promise<number> {
    let ended = 0;
    for (const name of roomNames) ended += await this.endRoom(name);
    return ended;
  }

  /**
   * Ends a connection that was still being set up when its document was deleted.
   *
   * @param payload - The connection and the room it joined.
   * @returns Once the document was looked up; the session goes on until it is gone at a second look.
   * @throws {Error} Never.
   */
  async connected({ documentName, connection }: Pick<connectedPayload, 'documentName' | 'connection'>): Promise<void> {
    if (await this.isDeleted(documentName)) void this.endIfStillDeleted(documentName, connection);
  }

  private async endIfStillDeleted(name: string, connection: Pick<connectedPayload['connection'], 'close'>): Promise<void> {
    await (this.dependencies.pause ?? aWhile)();
    const room = documentOf(name);
    if (!room || !(await this.isDeleted(name))) return;
    connection.close((await this.isProjectDeleted(room.projectId)) ? PROJECT_DELETED : FILE_DELETED);
  }

  private async endRoom(name: string): Promise<number> {
    const projectId = documentOf(name)?.projectId;
    const connections = this.dependencies.hocuspocus().documents.get(name)?.getConnections() ?? [];
    if (projectId === undefined || connections.length === 0) return 0;
    if (await this.isProjectDeleted(projectId)) return this.dependencies.projectRooms.closeProject(projectId);
    for (const connection of connections) connection.close(FILE_DELETED);
    return connections.length;
  }

  private async isDeleted(name: string): Promise<boolean> {
    const room = documentOf(name);
    if (!room) return false;
    return this.orStillThere(name, async () => (await this.dependencies.documentRepo.findByYjsStateId(YjsStateId.create(room.yjsStateId))) === null);
  }

  private async isProjectDeleted(projectId: string): Promise<boolean> {
    return this.orStillThere(projectId, async () => {
      const nodes = await this.dependencies.fileNodeRepo.findByProjectId(ProjectId.create(projectId));
      return nodes.length === 0;
    });
  }

  private async orStillThere(name: string, isGone: () => Promise<boolean>): Promise<boolean> {
    try {
      return await isGone();
    } catch (error) {
      this.dependencies.logger.error({ err: error, name }, 'Could not see whether a document or its project still exists; nobody is disconnected');
      return false;
    }
  }
}

/** Long enough for a project to be built again. */
function aWhile(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, LOOK_AGAIN_MS).unref();
  });
}

/** The ids in a document room's name; null for a presence room, which has no document. */
function documentOf(name: string): ReturnType<typeof parseContentRoom> {
  return isPresenceRoom(name) ? null : parseContentRoom(name);
}
