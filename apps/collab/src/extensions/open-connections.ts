import type { connectedPayload, Connection, Extension, Hocuspocus } from '@hocuspocus/server';
import { COLLAB_ACCESS_CHANGED } from '@asciidocollab/shared';
import type { Logger } from 'pino';
import { AUTH_UNREACHABLE, type ApiRights, type RightsAnswer } from '../api-rights.js';
import { isRoomOf } from './deleted-projects.js';

/** How a session ends whose person may do something else now; the browser connects again with the new rights. */
const ACCESS_CHANGED = { code: 1008, reason: COLLAB_ACCESS_CHANGED };

/** Whose access changed. */
export interface AccessChange {
  /** The person. */
  readonly userId: string;
  /** Where; when left out, sign-ins of theirs ended, and what was opened with one of those ends in every project. */
  readonly projectId?: string;
}

/** Keeps open connections at what the API allows now. */
export interface ConnectionChecks {
  /**
   * Asks again about the connections of one person, and ends those that may do something else now.
   *
   * @param change - Whose access changed, and where.
   * @returns How many connections were ended.
   */
  check(change: AccessChange): Promise<number>;
  /**
   * Asks again about every connection, for a change nobody told of.
   *
   * @returns How many connections were ended.
   */
  checkAll(): Promise<number>;
}

/** What the checks need. */
export interface OpenConnectionsDependencies {
  /** Gives the server that owns the rooms; asked when needed, as the server is built after this. */
  hocuspocus: () => Pick<Hocuspocus, 'documents'>;
  /** Answers what a person may do. */
  rights: Pick<ApiRights, 'ask'>;
  /** Told of connections that ended, and of questions without an answer. */
  logger: Pick<Logger, 'info' | 'warn'>;
}

/** Whether a connection ends whose sign-in is over: always, or unless it only ran out. */
type OverSignIn = 'ends' | 'ends-unless-run-out';

/**
 * Asks the API again about connections that are open, with the cookie each was made with, and ends those whose answer
 * is another one than when they began. The API decides, not the caller, so a call that is late or made twice ends
 * nothing that is still allowed, and the person's other browsers and projects go on. Without an answer a connection
 * goes on until the next round.
 *
 * A sign-in that runs out does not end a connection by itself: somebody may be reading or typing, which the API does
 * not see. One that was ended does. What tells them apart is the end the API named last.
 *
 * A connection still being set up belongs to no room yet and may have asked before the change. So the people named
 * lately are remembered, and a connection of theirs is asked about once more when it is made.
 */
export class OpenConnectionsExtension implements Extension, ConnectionChecks {
  /** People named since the last round, and between the two before; setting up a connection can outlast one. */
  private named = new Set<string>();
  private namedBefore = new Set<string>();

  /** @param dependencies - The rooms, the API and the log. */
  constructor(private readonly dependencies: OpenConnectionsDependencies) {}

  /**
   * Asks again about the connections of one person, and ends those that may do something else now.
   *
   * @param change - Whose access changed, and where.
   * @returns How many connections were ended.
   * @throws {Error} Never.
   */
  async check({ userId, projectId }: AccessChange): Promise<number> {
    this.named.add(userId);
    const theirs = this.connections(projectId).filter((connection) => connection.context.userId === userId);
    const overSignIn = projectId === undefined ? 'ends' : 'ends-unless-run-out';
    const outcomes = await Promise.all(groupsOf(theirs).map((group) => this.settle(group, overSignIn)));
    return outcomes.reduce((ended, outcome) => ended + outcome.ended, 0);
  }

  /**
   * Asks again about every connection, one question after the other. When the API can not be reached, the round ends.
   *
   * @returns How many connections were ended.
   * @throws {Error} Never.
   */
  async checkAll(): Promise<number> {
    this.namedBefore = this.named;
    this.named = new Set();
    let ended = 0;
    for (const group of groupsOf(this.connections())) {
      const outcome = await this.settle(group, 'ends-unless-run-out');
      ended += outcome.ended;
      if (outcome.isUnreachable) break;
    }
    return ended;
  }

  /**
   * Asks once more about a connection that was being set up while its person's access changed.
   *
   * @param payload - The connection.
   * @returns Once it is settled.
   * @throws {Error} Never.
   */
  async connected({ connection }: Pick<connectedPayload, 'connection'>): Promise<void> {
    const { userId } = connection.context;
    if (this.named.has(userId) || this.namedBefore.has(userId)) await this.settle([connection], 'ends-unless-run-out');
  }

  private connections(projectId?: string): Connection[] {
    return [...this.dependencies.hocuspocus().documents.values()]
      .filter((room) => projectId === undefined || isRoomOf(room, projectId))
      .flatMap((room) => room.getConnections());
  }

  /** Asks one question for connections that share their person, their room and their cookie. */
  private async settle(group: readonly Connection[], overSignIn: OverSignIn): Promise<{ ended: number; isUnreachable: boolean }> {
    const [{ document, request, context }] = group;
    const askedAt = Date.now();
    const answer = await this.dependencies.rights.ask(document.name, request.headers.get('cookie'), context.userId);
    if (answer.kind === 'unknown' || answer.kind === 'git-operation') {
      const entry = { resource: document.name, actor: context.userId, reason: answer.reason };
      this.dependencies.logger.warn(entry, 'Could not see whether open connections are still allowed; they go on, and are asked about again');
      return { ended: 0, isUnreachable: answer.reason === AUTH_UNREACHABLE };
    }
    const changed = group.filter((connection) => !goesOn(connection, answer, overSignIn, askedAt));
    for (const connection of changed) connection.close(ACCESS_CHANGED);
    if (changed.length > 0) {
      this.dependencies.logger.info({ resource: document.name, actor: context.userId, ended: changed.length }, 'Ended connections whose access changed');
    }
    return { ended: changed.length, isUnreachable: false };
  }
}

function groupsOf(connections: readonly Connection[]): Connection[][] {
  const groups = new Map<string, Connection[]>();
  for (const connection of connections) {
    const key = JSON.stringify([connection.context.userId, connection.document.name, connection.request.headers.get('cookie')]);
    const group = groups.get(key);
    if (group) group.push(connection);
    else groups.set(key, [connection]);
  }
  return [...groups.values()];
}

/** Whether a connection is still what the API answers, and notes until when its sign-in lasts. */
function goesOn(
  { context }: Connection,
  answer: Extract<RightsAnswer, { kind: 'granted' | 'refused' }>,
  overSignIn: OverSignIn,
  askedAt: number,
): boolean {
  if (answer.kind === 'refused' || answer.role !== (context.role ?? null)) return false;
  if (answer.sessionMsLeft !== null) {
    context.sessionEndsAt = askedAt + answer.sessionMsLeft;
    return true;
  }
  return overSignIn === 'ends-unless-run-out' && !(askedAt < context.sessionEndsAt);
}
