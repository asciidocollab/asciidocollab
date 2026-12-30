import type { FastifyInstance } from 'fastify';
import { UserId, RequestEmailChangeUseCase, NotificationDeliveryError, type RequestEmailChangeDependencies } from '@asciidocollab/domain';
import { FixedWindowLimiter, tooManyRequests } from '../../../plugins/agent-rate-limit';
import { withPasswordAttempt } from '../../../lib/password-attempts';
import { requestContextFrom } from '../../../lib/request-context';
import { requestLogger } from '../../../lib/request-logger';
import '../../../types/session';
import type { RequestEmailChangeDto, AuthSuccessResponseDto, AuthErrorResponseDto } from '@asciidocollab/shared';

/**
 * Registers `POST /auth/email/change-request`: a signed-in person asks for a new address with their current password.
 * Requests are limited per address they come from, and those that send mail per account as well. Wrong passwords are
 * counted by {@link withPasswordAttempt}.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function emailChangeRequestRoute(app: FastifyInstance): Promise<void> {
  const limit = app.config.auth.emailChangeRequest;
  const requestsPerAccount = new FixedWindowLimiter();

  app.post<{ Body: RequestEmailChangeDto }>('/auth/email/change-request', {
    config: {
      rateLimit: {
        max: limit.rateLimitMax,
        timeWindow: limit.rateLimitWindow,
      },
    },
    schema: {
      body: {
        type: 'object',
        required: ['newEmail', 'currentPassword'],
        properties: {
          newEmail: { type: 'string', format: 'email', maxLength: 254 },
          currentPassword: { type: 'string', minLength: 1 },
        },
      },
    },
  }, async (request, reply) => {
    if (!request.session.userId) {
      return reply.status(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      } satisfies AuthErrorResponseDto);
    }

    const { userId } = request.session;
    const { newEmail, currentPassword } = request.body;
    const { repos, services, config } = request.server;

    let hasSentMail = false;
    const notifier: RequestEmailChangeDependencies['notifier'] = {
      sendChangeRequestedNotice(to) {
        hasSentMail = true;
        return services.emailChangeNotifier.sendChangeRequestedNotice(to);
      },
      sendConfirmationEmail(to, rawToken) {
        hasSentMail = true;
        return services.emailChangeNotifier.sendConfirmationEmail(to, rawToken);
      },
    };

    const useCase = new RequestEmailChangeUseCase({
      users: repos.user,
      tokens: repos.emailChangeToken,
      failedSignIns: repos.authAttemptTelemetry,
      tokenGenerator: services.tokenGenerator,
      passwordHasher: services.passwordHasher,
      notifier,
      logger: requestLogger(request),
    });

    try {
      const result = await withPasswordAttempt(request, reply, async () => {
        const accountRequests = requestsPerAccount.hit(userId, limit, Date.now());
        if (!accountRequests.allowed) throw tooManyRequests(reply, accountRequests.resetSeconds);
        try {
          return await useCase.execute({
            userId: UserId.create(userId),
            newEmail,
            currentPassword,
            context: requestContextFrom(request),
            windowSizeMs: config.failedSignIn.coalesceWindowMinutes * 60_000,
          });
        } finally {
          // Whoever does not know the password must not use up the requests of the owner.
          if (!hasSentMail) requestsPerAccount.giveBack(userId, limit, Date.now());
        }
      });
      if (!result.success) {
        return reply.status(400).send({
          error: { code: 'INVALID_PASSWORD', message: result.error.message },
        } satisfies AuthErrorResponseDto);
      }
    } catch (error) {
      if (!(error instanceof NotificationDeliveryError)) throw error;
      request.log.warn({ err: error }, 'email change confirmation delivery failed');
    }

    return reply.status(200).send({
      message: 'If the address is available, a confirmation link has been sent',
    } satisfies AuthSuccessResponseDto);
  });
}
