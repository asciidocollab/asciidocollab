import { COLLAB_ACCESS_CHANGED, COLLAB_FILE_DELETED, COLLAB_PROJECT_DELETED } from '@asciidocollab/shared';
import { projectsApi } from '@/lib/api/projects';
import { ApiError } from '@/lib/api/transport';

/** What ends every session of a project for good. */
export type ProjectEnd = 'project-deleted' | 'no-access';

/** What a session can not come back from: there is nothing left to edit, or it is not for this person any more. */
export type SessionEnd = 'file-deleted' | ProjectEnd;

/** The reasons of the server that are an end by themselves. */
const ENDS: ReadonlyMap<unknown, SessionEnd> = new Map([
  [COLLAB_FILE_DELETED, 'file-deleted'],
  [COLLAB_PROJECT_DELETED, 'project-deleted'],
]);

/** The codes with which the API answers a question about a project that is over for the person who asks. */
const PROJECT_ENDS: ReadonlyMap<string, ProjectEnd> = new Map([
  ['404 NOT_FOUND', 'project-deleted'],
  ['403 FORBIDDEN', 'no-access'],
]);

/** Reads the reason of the server from a provider's `close` event; a lost connection has none. */
function reasonOf(payload: unknown): unknown {
  if (typeof payload !== 'object' || payload === null || !('event' in payload)) return undefined;
  const { event } = payload;
  return typeof event === 'object' && event !== null && 'reason' in event ? event.reason : undefined;
}

/**
 * Reads from a provider's `close` event whether the server ended the session for good.
 *
 * @param payload - What the event carries.
 * @returns What ended it, or null for any other close.
 */
export function endOf(payload: unknown): SessionEnd | null {
  return ENDS.get(reasonOf(payload)) ?? null;
}

/**
 * Reads from a provider's `close` event whether the server wants to be asked again what this person may do.
 * The connection itself stays open then, so the page has to start a new one.
 *
 * @param payload - What the event carries.
 * @returns True when their access changed, or their sign-in ended.
 */
export function isAccessChange(payload: unknown): boolean {
  return reasonOf(payload) === COLLAB_ACCESS_CHANGED;
}

/**
 * Tells whether a session has ended for good.
 *
 * @param refusal - Why there is no session, if there is none.
 * @returns True when nothing brings it back while this page is open.
 */
export function isSessionEnd(refusal: string | null): refusal is SessionEnd {
  return refusal === 'file-deleted' || isProjectEnd(refusal);
}

/**
 * Tells whether the whole project has ended for this person, and not only one file.
 *
 * @param refusal - Why there is no session, if there is none.
 * @returns True when the project is deleted or not open to them any more.
 */
export function isProjectEnd(refusal: string | null): refusal is ProjectEnd {
  return refusal === 'project-deleted' || refusal === 'no-access';
}

/**
 * Asks the API whether a project is over for this person. A collaboration session that is refused does not say why,
 * and somebody who was offline when it happened was not told.
 *
 * @param projectId - Which one to ask about.
 * @returns What ended it, or null. Only the API itself is believed, by its error code: a proxy can answer 404 while
 *   the API restarts.
 */
export async function findProjectEnd(projectId: string): Promise<ProjectEnd | null> {
  try {
    await projectsApi.get(projectId);
    return null;
  } catch (error) {
    return error instanceof ApiError ? PROJECT_ENDS.get(`${error.status} ${error.code}`) ?? null : null;
  }
}
