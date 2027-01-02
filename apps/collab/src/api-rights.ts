import { COLLAB_AUTH_DOCUMENT_PATH, COLLAB_AUTH_PRESENCE_PATH, COLLAB_REFUSED_DURING_GIT_OPERATION, isPresenceRoom } from '@asciidocollab/shared';
import { parsePresenceRoom, parseRoomName } from './server.js';

type FetchFunction = typeof globalThis.fetch;

/** The API's answer while git is changing the project's content; the only refusal that ends by itself. */
const GIT_OPERATION_IN_PROGRESS_STATUS = 409;

/** The reason of an answer that never came. */
export const AUTH_UNREACHABLE = 'auth_unreachable';

const SIGNED_OUT_STATUS = 401;
const FORBIDDEN_STATUS = 403;

/** What the API says about one person and one room. */
export type RightsAnswer =
  /**
   * They may be in it. The role is that in a document; a presence room has none. Without a further request the
   * browser stays signed in for `sessionMsLeft`; null says that it is not any more.
   */
  | { readonly kind: 'granted'; readonly userId: string; readonly role: 'editor' | 'observer' | null; readonly sessionMsLeft: number | null }
  /** They may not, because the browser is not signed in or the room is not open to them. */
  | { readonly kind: 'refused'; readonly reason: string; readonly isSignedOut: boolean }
  /** Nobody may at the moment. */
  | { readonly kind: 'git-operation'; readonly reason: string }
  /** Nobody knows: there was no answer, or none that can be read. */
  | { readonly kind: 'unknown'; readonly reason: string; readonly errorClass?: string };

/** How the API is reached. */
export interface ApiRightsOptions {
  /** Base URL of the apps/api internal server (for example, http://127.0.0.1:4001). */
  apiInternalUrl: string;
  /** Maximum milliseconds to wait for the auth endpoint before rejecting. */
  authTimeoutMs: number;
  /** Injectable fetch function (defaults to globalThis.fetch). */
  fetch?: FetchFunction;
}

/**
 * Asks the API what a browser may do in a room, for a new connection and again for one that is open. The API alone
 * decides; nothing is concluded here from what it said before.
 */
export class ApiRights {
  /** @param options - How the API is reached. */
  constructor(private readonly options: ApiRightsOptions) {}

  /**
   * Asks about a room on behalf of a browser.
   *
   * @param room - The room's name.
   * @param cookie - The browser's cookies as it sent them when it connected.
   * @param openFor - The person of a connection that is open already. The answer is about them, signed in or not.
   *   Left out for a new connection, whose person is the one who is signed in.
   * @returns The answer; `unknown` when there was none.
   * @throws {Error} Never.
   */
  async ask(room: string, cookie: string | null, openFor?: string): Promise<RightsAnswer> {
    const path = pathFor(room);
    if (path === null) return { kind: 'unknown', reason: 'invalid_room' };
    let response: Awaited<ReturnType<FetchFunction>>;
    try {
      const url = `${this.options.apiInternalUrl}${path}${openFor === undefined ? '' : `&openFor=${encodeURIComponent(openFor)}`}`;
      response = await (this.options.fetch ?? globalThis.fetch)(url, {
        signal: AbortSignal.timeout(this.options.authTimeoutMs),
        headers: cookie ? { Cookie: cookie } : {},
      });
    } catch (error) {
      return { kind: 'unknown', reason: AUTH_UNREACHABLE, errorClass: error instanceof Error ? error.constructor.name : 'Error' };
    }

    const { status } = response;
    if (status === GIT_OPERATION_IN_PROGRESS_STATUS) return { kind: 'git-operation', reason: COLLAB_REFUSED_DURING_GIT_OPERATION };
    if (status === SIGNED_OUT_STATUS || status === FORBIDDEN_STATUS) {
      return { kind: 'refused', reason: `auth_status_${status}`, isSignedOut: status === SIGNED_OUT_STATUS };
    }
    if (status !== 200) return { kind: 'unknown', reason: `auth_status_${status}` };
    return readGrant(await response.json().catch(() => null), isPresenceRoom(room));
  }
}

/**
 * The endpoint for a room. The collab server owns the room names and the API authorizes typed ids, so a name with
 * others in it has none.
 */
function pathFor(room: string): string | null {
  try {
    if (isPresenceRoom(room)) return `${COLLAB_AUTH_PRESENCE_PATH}?projectId=${encodeURIComponent(parsePresenceRoom(room).projectId.value)}`;
    const { projectId, yjsStateId } = parseRoomName(room);
    return `${COLLAB_AUTH_DOCUMENT_PATH}?projectId=${encodeURIComponent(projectId.value)}&yjsStateId=${encodeURIComponent(yjsStateId.value)}`;
  } catch {
    return null;
  }
}

function readGrant(body: unknown, isPresence: boolean): RightsAnswer {
  const malformed: RightsAnswer = { kind: 'unknown', reason: 'auth_malformed_response' };
  if (typeof body !== 'object' || body === null || !('userId' in body) || typeof body.userId !== 'string') return malformed;
  const sessionMsLeft = 'sessionMsLeft' in body && typeof body.sessionMsLeft === 'number' ? body.sessionMsLeft : null;
  if (isPresence) return { kind: 'granted', userId: body.userId, role: null, sessionMsLeft };
  if (!('role' in body) || (body.role !== 'editor' && body.role !== 'observer')) return malformed;
  return { kind: 'granted', userId: body.userId, role: body.role, sessionMsLeft };
}
