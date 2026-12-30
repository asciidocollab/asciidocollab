import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  DuplicateEmailError,
  InvalidPasswordError,
  type InvalidTokenError,
  type LinkConfirmationDependencies,
  type LinkConfirmationInput,
  type Result,
} from '@asciidocollab/domain';
import type { AuthErrorResponseDto, ConfirmLinkDto } from '@asciidocollab/shared';
import type { AgentRateLimit } from '../config/schema-agent';
import { FixedWindowLimiter, tooManyRequests } from '../plugins/agent-rate-limit';
import { requestContextFrom } from './request-context';
import { requestLogger } from './request-logger';

/** Why a link or its password is refused. */
type LinkRefusal = InvalidTokenError | InvalidPasswordError | DuplicateEmailError;

/**
 * Finds the answer to a refused confirmation. A taken address is named as the reason, because only somebody with a
 * good link and the right password gets that far.
 *
 * @param error - Why it was refused.
 * @returns The status with the code and message of the body.
 */
function refusalAnswer(error: LinkRefusal): { /** HTTP status. */ status: number; /** Error body. */ error: AuthErrorResponseDto['error'] } {
  if (error instanceof DuplicateEmailError) {
    return { status: 409, error: { code: 'DUPLICATE_EMAIL', message: 'Another account has this address by now' } };
  }
  const [status, code] = error instanceof InvalidPasswordError ? [401, 'INVALID_PASSWORD'] : [400, 'INVALID_TOKEN'];
  return { status, error: { code, message: error.message } };
}

/** What is particular to one kind of mailed link. */
export interface LinkConfirmation<Confirmed> {
  /** Attempts per window, counted for each address they come from and for each link. */
  limit: AgentRateLimit;
  /**
   * Checks the link and the password and stores what the link confirms.
   *
   * @param dependencies - The accounts, checks and records.
   * @param input - The token and password, and where they came from.
   * @returns What was confirmed, or why not.
   */
  confirm: (
    dependencies: LinkConfirmationDependencies,
    input: LinkConfirmationInput,
  ) => Promise<Result<Confirmed, LinkRefusal>>;
  /**
   * Answers a confirmation that was stored.
   *
   * @param confirmed - What was confirmed.
   * @param request - The request that confirmed it.
   * @param reply - Reply to send.
   * @returns The sent reply.
   */
  answer: (confirmed: Confirmed, request: FastifyRequest, reply: FastifyReply) => Promise<FastifyReply>;
}

/**
 * Registers the POST behind a mailed link. It takes the token and the password of the account, so opening the link,
 * which programs that check mail do as well, never changes anything.
 *
 * Attempts are limited per address they come from, and also per link: whoever has a link could otherwise guess the
 * password from many addresses. A password may be as long as registering allows, so none is refused for its length.
 *
 * @param app - The Fastify instance to register the route on.
 * @param url - The path of the route.
 * @param link - What this kind of link confirms, and how often it may be tried.
 */
export function registerLinkConfirmation<Confirmed>(app: FastifyInstance, url: string, link: LinkConfirmation<Confirmed>): void {
  const { rateLimitMax, rateLimitWindow } = link.limit;
  const attemptsPerLink = new FixedWindowLimiter();

  app.post<{ Body: ConfirmLinkDto }>(url, {
    config: { rateLimit: { max: rateLimitMax, timeWindow: rateLimitWindow } },
    schema: {
      body: {
        type: 'object',
        required: ['token', 'password'],
        properties: {
          token: { type: 'string', minLength: 1, maxLength: 1024 },
          password: { type: 'string', minLength: 1 },
        },
      },
    },
  }, async (request, reply) => {
    const { token, password } = request.body;
    const { repos, services, config } = request.server;

    const attempt = attemptsPerLink.hit(services.tokenGenerator.hashToken(token), link.limit, Date.now());
    if (!attempt.allowed) throw tooManyRequests(reply, attempt.resetSeconds);

    const result = await link.confirm({
      users: repos.user,
      auditLog: repos.auditLog,
      failedSignIns: repos.authAttemptTelemetry,
      tokenGenerator: services.tokenGenerator,
      passwordHasher: services.passwordHasher,
      logger: requestLogger(request),
    }, {
      token,
      password,
      context: requestContextFrom(request),
      windowSizeMs: config.failedSignIn.coalesceWindowMinutes * 60_000,
    });

    if (result.success) return link.answer(result.value, request, reply);
    const { status, error } = refusalAnswer(result.error);
    return reply.status(status).send({ error } satisfies AuthErrorResponseDto);
  });
}
