import type { FastifyInstance } from 'fastify';
import { GetOpenRegistrationUseCase } from '@asciidocollab/domain';
import type { OpenRegistrationStatusDto } from '@asciidocollab/shared';

/**
 * Registers `GET /auth/open-registration-status`, which tells the sign-in and registration pages, before
 * anybody is signed in, whether people can register and whether they then have to verify their address.
 *
 * @param app - The Fastify instance.
 */
export async function openRegistrationStatusRoute(app: FastifyInstance): Promise<void> {
  app.get('/auth/open-registration-status', {
    config: {
      rateLimit: {
        max: app.config.admin.openRegistration.rateLimitMax,
        timeWindow: app.config.admin.openRegistration.rateLimitWindow,
      },
    },
  }, async (request, reply) => {
    const useCase = new GetOpenRegistrationUseCase(request.server.repos.systemSetting);
    const { enabled } = await useCase.execute();
    return reply.status(200).send({
      openRegistration: enabled,
      emailVerificationRequired: request.server.config.auth.emailVerification.required,
    } satisfies OpenRegistrationStatusDto);
  });
}
