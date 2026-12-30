import type { FastifyInstance } from 'fastify';
import { ConfirmEmailChangeUseCase } from '@asciidocollab/domain';
import type { AuthSuccessResponseDto } from '@asciidocollab/shared';
import { registerLinkConfirmation } from '../../../lib/link-confirmation';

/**
 * Registers `POST /auth/email/confirm`: a person who has the link sent to their new address and enters the password
 * of the account gives the account that address. Sessions stay as they are; nobody is signed in or out.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function emailConfirmRoute(app: FastifyInstance): Promise<void> {
  registerLinkConfirmation(app, '/auth/email/confirm', {
    limit: app.config.auth.emailConfirm,
    confirm: (dependencies, input) => new ConfirmEmailChangeUseCase({
      ...dependencies,
      tokens: app.repos.emailChangeToken,
      notifier: app.services.emailChangeNotifier,
    }).execute(input),
    answer: async (_confirmed, _request, reply) =>
      reply.status(200).send({ message: 'Email address updated successfully' } satisfies AuthSuccessResponseDto),
  });
}
