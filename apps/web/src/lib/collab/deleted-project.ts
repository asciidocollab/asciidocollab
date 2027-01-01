import { COLLAB_FILE_DELETED, COLLAB_PROJECT_DELETED } from '@asciidocollab/shared';
import { projectsApi } from '@/lib/api/projects';
import { ApiError } from '@/lib/api/transport';

/** What a session can not come back from: there is nothing left to edit. */
export type Deletion = 'file-deleted' | 'project-deleted';

/** The reasons of the server that mean a deletion. */
const DELETIONS: ReadonlyMap<unknown, Deletion> = new Map([
  [COLLAB_FILE_DELETED, 'file-deleted'],
  [COLLAB_PROJECT_DELETED, 'project-deleted'],
]);

/**
 * Reads from a provider's `close` event whether the server ended the session because something was deleted.
 *
 * @param payload - What the event carries.
 * @returns What was deleted, or null for any other end; a lost connection has no reason.
 */
export function deletionThatEnded(payload: unknown): Deletion | null {
  if (typeof payload !== 'object' || payload === null || !('event' in payload)) return null;
  const { event } = payload;
  if (typeof event !== 'object' || event === null || !('reason' in event)) return null;
  return DELETIONS.get(event.reason) ?? null;
}

/**
 * Tells whether a session has ended for good.
 *
 * @param refusal - Why there is no session, if there is none.
 * @returns True when what it was for is deleted.
 */
export function isDeletion(refusal: string | null): refusal is Deletion {
  return refusal === 'file-deleted' || refusal === 'project-deleted';
}

/**
 * Asks the API whether a project is gone. A collaboration session that is refused does not say why, and
 * somebody who was offline during the deletion was not told.
 *
 * @param projectId - Which one to ask about.
 * @returns True only when the API itself says so, by its error code: a proxy can answer 404 while the API restarts.
 */
export async function isProjectDeleted(projectId: string): Promise<boolean> {
  try {
    await projectsApi.get(projectId);
    return false;
  } catch (error) {
    return error instanceof ApiError && error.status === 404 && error.code === 'NOT_FOUND';
  }
}
