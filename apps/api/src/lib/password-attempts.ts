import type { FastifyReply, FastifyRequest } from 'fastify';
import { InvalidPasswordError, type DomainError, type Result } from '@asciidocollab/domain';
import type { AgentRateLimit } from '../config/schema-agent';
import { tooManyRequests } from '../plugins/agent-rate-limit';
import '../types/session';

/** The passwords entered in one session in the current window. */
interface SessionAttempts {
  /** When the window began, in milliseconds. */
  readonly startedAt: number;
  /** How many turned out wrong. */
  wrong: number;
  /** How many are being checked. */
  running: number;
}

/** The wrong passwords of each session, in this process. One for the whole server, so that all routes count together. */
export class PasswordAttempts {
  private readonly sessions = new Map<string, SessionAttempts>();

  /**
   * @param limit - Wrong passwords per session and window.
   */
  constructor(private readonly limit: AgentRateLimit) {}

  /**
   * Takes an attempt, for the time it is being checked. Those being checked count too, so that attempts that arrive
   * together cannot exceed the limit.
   *
   * @param sessionId - Where the password is entered.
   * @param reply - Gets the header that says when to try again.
   * @returns Settles the attempt. Call it once, with whether the password was wrong. It returns whether that used up
   *   the last attempt.
   * @throws {Error} The error of a 429 when no attempt is left.
   */
  take(sessionId: string, reply: FastifyReply): (isWrong: boolean) => boolean {
    const now = Date.now();
    this.dropOldWindows(now);
    const attempts = this.sessions.get(sessionId) ?? { startedAt: now, wrong: 0, running: 0 };
    if (attempts.wrong + attempts.running >= this.limit.rateLimitMax) {
      throw tooManyRequests(reply, Math.ceil((attempts.startedAt + this.limit.rateLimitWindow - now) / 1000));
    }
    attempts.running += 1;
    this.sessions.set(sessionId, attempts);

    return (isWrong) => {
      attempts.running -= 1;
      if (isWrong) attempts.wrong += 1;
      return isWrong && attempts.wrong >= this.limit.rateLimitMax;
    };
  }

  /**
   * Tells whether a session has entered as many wrong passwords as it may.
   *
   * @param sessionId - Where the passwords were entered.
   * @returns True until the window ends, also when the session could not be ended.
   */
  isUsedUp(sessionId: string): boolean {
    return (this.sessions.get(sessionId)?.wrong ?? 0) >= this.limit.rateLimitMax;
  }

  private dropOldWindows(now: number): void {
    for (const [sessionId, { startedAt }] of this.sessions) {
      if (now >= startedAt + this.limit.rateLimitWindow) this.sessions.delete(sessionId);
    }
  }
}

/** Ends the session of a request. A failure is only logged: the next attempt counted here tries again. */
async function endSession(request: FastifyRequest): Promise<void> {
  try {
    await request.session.destroy();
  } catch (error) {
    request.log.warn({ err: error }, 'could not end a session with too many wrong passwords');
  }
}

/**
 * Runs work that checks the password of a signed-in person. Only a wrong password stays counted: success, another
 * refusal and an error do not. The wrong one that uses up the last attempt ends the session, so whoever took over a
 * session and guesses the password loses it. Do not read `request.session` after a wrong password.
 *
 * Counted per session, from whatever address: a new session takes the password, so this bounds the guesses for an
 * account, while nobody can use up the attempts its owner has in their own session.
 *
 * @param request - The request of a signed-in person.
 * @param reply - Gets the header that says when to try again.
 * @param run - Checks the password and does what it is for.
 * @returns What the work returned.
 * @throws {Error} The error of a 429 when the session has no attempts left, or what the work throws.
 */
export async function withPasswordAttempt<T>(
  request: FastifyRequest,
  reply: FastifyReply,
  run: () => Promise<Result<T, DomainError>>,
): Promise<Result<T, DomainError>> {
  const { passwordAttempts } = request.server;
  const { sessionId } = request.session;
  let settle: (isWrong: boolean) => boolean;
  try {
    settle = passwordAttempts.take(sessionId, reply);
  } catch (error) {
    // A session that is still there although it has no attempts left could not be ended before.
    if (passwordAttempts.isUsedUp(sessionId)) await endSession(request);
    throw error;
  }
  let isWrong = false;
  try {
    const result = await run();
    isWrong = !result.success && result.error instanceof InvalidPasswordError;
    return result;
  } finally {
    if (settle(isWrong)) await endSession(request);
  }
}
