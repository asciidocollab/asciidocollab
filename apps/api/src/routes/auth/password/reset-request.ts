import type { FastifyInstance } from 'fastify';
import { Email, RequestPasswordResetUseCase } from '@asciidocollab/domain';
import { limitMailPerAddress } from '../../../lib/mail-per-address';
import { requestContextFrom } from '../../../lib/request-context';
import { requestLogger } from '../../../lib/request-logger';
import type { RequestPasswordResetDto, AuthSuccessResponseDto } from '@asciidocollab/shared';

/**
 * Registers `POST /auth/password/reset/request`, where anybody can ask for a password-reset link. The answer never says
 * whether a mail was sent. One address gets a limited number of mails, whoever asks.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function passwordResetRequestRoute(app: FastifyInstance): Promise<void> {
  const { rateLimitMax, rateLimitWindow, addressRateLimitMax } = app.config.auth.passwordReset;
  const mayMail = limitMailPerAddress(addressRateLimitMax, rateLimitWindow);

  app.post<{ Body: RequestPasswordResetDto }>('/auth/password/reset/request', {
    config: {
      rateLimit: { max: rateLimitMax, timeWindow: rateLimitWindow },
    },
    schema: {
      body: {
        type: 'object',
        required: ['email'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 254 },
        },
      },
    },
  }, async (request, reply) => {
    const email = Email.create(request.body.email);

    const useCase = new RequestPasswordResetUseCase(
      request.server.repos.user,
      request.server.repos.passwordResetToken,
      request.server.services.tokenGenerator,
      request.server.services.passwordResetNotifier,
      {
        repo: request.server.repos.authAttemptTelemetry,
        windowSizeMs: request.server.config.failedSignIn.coalesceWindowMinutes * 60_000,
      },
      requestLogger(request),
    );

    await useCase.execute(email, requestContextFrom(request), mayMail(email));

    return reply.status(200).send({ message: 'If the email exists, a reset link has been sent' } satisfies AuthSuccessResponseDto);
  });
}
