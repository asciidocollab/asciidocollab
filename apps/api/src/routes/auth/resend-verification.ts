import type { FastifyInstance } from 'fastify';
import { Email, ResendVerificationEmailUseCase } from '@asciidocollab/domain';
import { limitMailPerAddress } from '../../lib/mail-per-address';
import type { AuthSuccessResponseDto, ResendVerificationDto } from '@asciidocollab/shared';

/**
 * Registers `POST /auth/resend-verification`, where anybody can ask for another verification link. It is
 * public because an unverified account cannot sign in, so its answer never says whether a mail was sent. One address
 * gets a limited number of mails, whoever asks.
 *
 * @param app - The Fastify instance.
 */
export async function resendVerificationRoute(app: FastifyInstance): Promise<void> {
  const { rateLimitMax, rateLimitWindow, addressRateLimitMax } = app.config.auth.emailVerification;
  const mayMail = limitMailPerAddress(addressRateLimitMax, rateLimitWindow);

  app.post<{ Body: ResendVerificationDto }>('/auth/resend-verification', {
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
    const useCase = new ResendVerificationEmailUseCase(
      request.server.repos.user,
      request.server.repos.emailVerificationToken,
      request.server.services.tokenGenerator,
      request.server.services.emailVerificationNotifier,
      request.server.config.auth.emailVerification.required,
    );

    const email = Email.create(request.body.email);
    await useCase.execute(email, mayMail(email));

    return reply.status(202).send({
      message: 'If this address has an account that is waiting for confirmation, a new link is on its way.',
    } satisfies AuthSuccessResponseDto);
  });
}
