import {
  COLLAB_AUTH_DOCUMENT_PATH, COLLAB_AUTH_PRESENCE_PATH, COLLAB_OTHER_USER, COLLAB_REFUSED_DURING_GIT_OPERATION, COLLAB_SIGNED_OUT,
  SESSION_COOKIE_NAME, isPresenceRoom,
} from '@asciidocollab/shared';
import { parsePresenceRoom, parseRoomName } from './server.js';

type FetchFunction = typeof globalThis.fetch;

/** The API's answer while git is changing the project's content; the only refusal that ends by itself. */
const GIT_OPERATION_IN_PROGRESS_STATUS = 409;

/** The reason of an answer that never came. */
export const AUTH_UNREACHABLE = 'auth_unreachable';

const SIGNED_OUT_STATUS = 401;
const FORBIDDEN_STATUS = 403;
/** The refusals of a request that say nothing about who asks: too slow, and too many. */
const PASSING_STATUSES: ReadonlySet<number> = new Set([408, 429]);

/** What the API says about one person and one room. */
export type RightsAnswer =
  /**
   * They may be in it. The role is that in a document; a presence room has none. Without a further request the
   * browser stays signed in for `sessionMsLeft`; null says that it is not any more.
   */
  | { readonly kind: 'granted'; readonly userId: string; readonly role: 'editor' | 'observer' | null; readonly sessionMsLeft: number | null }
  /** They may not. `told` is what the browser can act on: it is not signed in, or signed in as somebody else. */
  | { readonly kind: 'refused'; readonly reason: string; readonly told?: typeof COLLAB_SIGNED_OUT | typeof COLLAB_OTHER_USER }
  /** Nobody may at the moment. */
  | { readonly kind: 'git-operation'; readonly reason: string }
  /** Nobody knows: there was no answer, or none that can be read. */
  | { readonly kind: 'unknown'; readonly reason: string; readonly errorClass?: string };

/** A question to the API. */
export interface RightsQuestion {
  /** The room's name. */
  readonly room: string;
  /** The browser's cookies as it sent them when it connected. Only the one of the session goes to the API. */
  readonly cookie: string | null;
  /** The person of a connection that is open already. The answer is about them, signed in or not. */
  readonly openFor?: string;
  /** The person the page of a new connection names as its own. Anybody else who is signed in is refused. */
  readonly openedBy?: string;
}

/**
 * The session cookie of a browser, ready to be sent on. The others mean nothing to the API, and would count against
 * the length of a request.
 *
 * @param cookies - The browser's `Cookie` header.
 * @returns The first cookie of that name, which is the one the API would read too; empty when there is none.
 */
export function sessionCookieOf(cookies: string | null): string {
  const pairs = (cookies ?? '').split(';').map((pair) => pair.trim());
  return pairs.find((pair) => pair.startsWith(`${SESSION_COOKIE_NAME}=`)) ?? '';
}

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
   * @param question - The room, the browser, and the person it is about.
   * @returns The answer; `unknown` when there was none.
   * @throws {Error} Never.
   */
  async ask({ room, cookie, openFor, openedBy }: RightsQuestion): Promise<RightsAnswer> {
    const path = pathFor(room);
    if (path === null) return { kind: 'refused', reason: 'invalid_room' };
    const person = new URLSearchParams({ ...(openFor !== undefined && { openFor }), ...(openedBy !== undefined && { openedBy }) });
    const session = sessionCookieOf(cookie);
    let response: Awaited<ReturnType<FetchFunction>>;
    try {
      const url = `${this.options.apiInternalUrl}${path}${person.size > 0 ? `&${person.toString()}` : ''}`;
      response = await (this.options.fetch ?? globalThis.fetch)(url, {
        signal: AbortSignal.timeout(this.options.authTimeoutMs),
        headers: session ? { Cookie: session } : {},
      });
    } catch (error) {
      return { kind: 'unknown', reason: AUTH_UNREACHABLE, errorClass: error instanceof Error ? error.constructor.name : 'Error' };
    }

    const { status } = response;
    if (status === GIT_OPERATION_IN_PROGRESS_STATUS) return { kind: 'git-operation', reason: COLLAB_REFUSED_DURING_GIT_OPERATION };
    const reason = `auth_status_${status}`;
    if (status === SIGNED_OUT_STATUS) return { kind: 'refused', reason, told: COLLAB_SIGNED_OUT };
    // Every other 4xx is about the request itself, and the same question would get it again.
    if (status >= 400 && status < 500 && status !== FORBIDDEN_STATUS && !PASSING_STATUSES.has(status)) return { kind: 'refused', reason };
    if (status !== 200 && status !== FORBIDDEN_STATUS) return { kind: 'unknown', reason };
    const body: unknown = await response.json().catch(() => null);
    if (status === 200) return readGrant(body, isPresenceRoom(room));
    return saysOtherUser(body) ? { kind: 'refused', reason: COLLAB_OTHER_USER, told: COLLAB_OTHER_USER } : { kind: 'refused', reason };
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

function saysOtherUser(body: unknown): boolean {
  return typeof body === 'object' && body !== null && 'error' in body && body.error === COLLAB_OTHER_USER;
}

function readGrant(body: unknown, isPresence: boolean): RightsAnswer {
  const malformed: RightsAnswer = { kind: 'unknown', reason: 'auth_malformed_response' };
  if (typeof body !== 'object' || body === null || !('userId' in body) || typeof body.userId !== 'string') return malformed;
  const sessionMsLeft = 'sessionMsLeft' in body && typeof body.sessionMsLeft === 'number' ? body.sessionMsLeft : null;
  if (isPresence) return { kind: 'granted', userId: body.userId, role: null, sessionMsLeft };
  if (!('role' in body) || (body.role !== 'editor' && body.role !== 'observer')) return malformed;
  return { kind: 'granted', userId: body.userId, role: body.role, sessionMsLeft };
}
