import {
  COLLAB_ACCESS_CHANGED, COLLAB_FILE_DELETED, COLLAB_OTHER_USER, COLLAB_PROJECT_DELETED, COLLAB_SIGNED_OUT,
} from '@asciidocollab/shared';
import { authApi } from '@/lib/api/auth';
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
 * Reads from a provider's `authenticationFailed` event whether the server turned away the browser, and not the page's
 * person: nobody is signed in there, or somebody else is. Signing in again ends that.
 *
 * @param payload - What the event carries.
 * @returns True when nothing was said about what the page's person may do.
 */
export function isOtherSignIn(payload: unknown): boolean {
  if (typeof payload !== 'object' || payload === null || !('reason' in payload)) return false;
  return payload.reason === COLLAB_SIGNED_OUT || payload.reason === COLLAB_OTHER_USER;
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
 * @param userId - The person the page was opened by. The browser may be signed in as somebody else by now, and what
 *   the API refuses them says nothing about this person.
 * @returns What ended it, or null. Only the API itself is believed, by its error code: a proxy can answer 404 while
 *   the API restarts.
 */
export async function findProjectEnd(projectId: string, userId: string | undefined): Promise<ProjectEnd | null> {
  const wasSignedIn = await isSignedIn(userId);
  try {
    await projectsApi.get(projectId);
    return null;
  } catch (error) {
    if (!(error instanceof ApiError)) return null;
    if (error.status === 404 && error.code === 'NOT_FOUND') return 'project-deleted';
    const isRefused = error.status === 403 && error.code === 'FORBIDDEN';
    // Who is signed in can change while the API is asked, so they have to be both before and after.
    return isRefused && wasSignedIn && (await isSignedIn(userId)) ? 'no-access' : null;
  }
}

/** Whether the browser is signed in as this person; no answer counts as no. */
async function isSignedIn(userId: string | undefined): Promise<boolean> {
  try {
    const me = await authApi.me();
    return me.userId === userId;
  } catch {
    return false;
  }
}
