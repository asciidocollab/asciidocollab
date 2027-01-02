import type { beforeHandleMessagePayload, connectedPayload, Connection, Extension, Hocuspocus } from '@hocuspocus/server';
import { COLLAB_ACCESS_CHANGED } from '@asciidocollab/shared';
import type { Logger } from 'pino';
import { sessionCookieOf, type ApiRights, type RightsAnswer } from '../api-rights.js';
import { isRoomOf } from './deleted-projects.js';

/** How a session ends whose person may do something else now; the browser connects again with the new rights. */
const ACCESS_CHANGED = { code: 1008, reason: COLLAB_ACCESS_CHANGED };

/** How many questions are on their way at once. The API answers everybody else as well. */
const QUESTIONS_AT_ONCE = 4;

/** How long after a question without an answer it is asked once more. */
const ASK_AGAIN_MS = 5000;

/** Whose access changed. */
export interface AccessChange {
  /** The person. */
  readonly userId: string;
  /** Where; everywhere when left out, as when their sign-ins ended. */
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
  /** Replaces the wait before a question without an answer is asked once more, in milliseconds. */
  askAgainMs?: number;
}

/**
 * Asks the API again about connections that are open, with the sign-in each was made with, and ends those whose answer
 * is another one than when they began. The API decides, not the caller, so a call that is late or made twice ends
 * nothing that is still allowed, and the person's other browsers and projects go on. Without an answer a connection
 * goes on, and is asked about once more soon and then in the next round.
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
  /** What was ended here, for as long as messages of it may still be waiting. */
  private readonly ended = new WeakSet<Connection>();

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
    return this.settle(this.connections(projectId).filter((connection) => connection.context.userId === userId));
  }

  /**
   * Asks again about every connection.
   *
   * @returns How many connections were ended.
   * @throws {Error} Never.
   */
  async checkAll(): Promise<number> {
    this.namedBefore = this.named;
    this.named = new Set();
    return this.settle(this.connections());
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
    if (this.named.has(userId) || this.namedBefore.has(userId)) await this.settle([connection]);
  }

  /**
   * Leaves out what was still waiting when a connection was ended here. The browser has not been told that it arrived,
   * keeps it, and sends it again once it is let in. What waits when a browser leaves by itself is still taken.
   *
   * @param payload - The connection of the message.
   * @returns When the message may be handled.
   * @throws {object} The code and the reason of the end.
   */
  async beforeHandleMessage({ connection }: Pick<beforeHandleMessagePayload, 'connection'>): Promise<void> {
    if (this.ended.has(connection)) throw ACCESS_CHANGED;
  }

  private connections(projectId?: string): Connection[] {
    return [...this.dependencies.hocuspocus().documents.values()]
      .filter((room) => projectId === undefined || isRoomOf(room, projectId))
      .flatMap((room) => room.getConnections());
  }

  /** Asks about connections, and ends those whose answer is another one. Returns how many that were. */
  private async settle(connections: readonly Connection[], isSecondTime = false): Promise<number> {
    const { rights, logger, askAgainMs = ASK_AGAIN_MS } = this.dependencies;
    let ended = 0;
    const unanswered: Connection[] = [];
    const reasons = new Set<string>();
    await inTurns(groupsOf(connections), async (group) => {
      const [{ document, request, context }] = group;
      const askedAt = Date.now();
      const answer = await rights.ask({ room: document.name, cookie: request.headers.get('cookie'), openFor: context.userId });
      if (answer.kind === 'unknown' || answer.kind === 'git-operation') {
        unanswered.push(...group);
        reasons.add(answer.reason);
        return;
      }
      const changed = group.filter((connection) => !goesOn(connection, answer, askedAt));
      for (const connection of changed) this.end(connection);
      ended += changed.length;
    });

    if (ended > 0) logger.info({ ended }, 'Ended connections whose access changed');
    if (unanswered.length > 0) {
      logger.warn({ unanswered: unanswered.length, reasons: [...reasons] }, 'Could not see whether open connections are still allowed; they go on, and are asked about again');
      const askAgain = () => void this.settle(unanswered.filter((connection) => connection.document.hasConnection(connection)), true);
      if (!isSecondTime) setTimeout(askAgain, askAgainMs).unref();
    }
    return ended;
  }

  private end(connection: Connection): void {
    this.ended.add(connection);
    connection.close(ACCESS_CHANGED);
  }
}

/** Does the work for each item, a few at a time, so that one that takes long holds up none of the others. */
async function inTurns<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const waiting = items.values();
  const worker = async (): Promise<void> => {
    for (const item of waiting) await work(item);
  };
  await Promise.all(Array.from({ length: QUESTIONS_AT_ONCE }, worker));
}

/** Puts connections together that one answer is for: the same person, room and sign-in. */
function groupsOf(connections: readonly Connection[]): Connection[][] {
  const groups = new Map<string, Connection[]>();
  for (const connection of connections) {
    const session = sessionCookieOf(connection.request.headers.get('cookie'));
    const key = JSON.stringify([connection.context.userId, connection.document.name, session]);
    const group = groups.get(key);
    if (group) group.push(connection);
    else groups.set(key, [connection]);
  }
  return [...groups.values()];
}

/** Whether a connection is still what the API answers, and notes until when its sign-in lasts. */
function goesOn({ context }: Connection, answer: Extract<RightsAnswer, { kind: 'granted' | 'refused' }>, askedAt: number): boolean {
  if (answer.kind === 'refused' || answer.role !== (context.role ?? null)) return false;
  if (answer.sessionMsLeft !== null) {
    context.sessionEndsAt = askedAt + answer.sessionMsLeft;
    return true;
  }
  // It may have run out while the question was on its way.
  return !(Date.now() < context.sessionEndsAt);
}
