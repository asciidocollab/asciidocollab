import type { FastifyInstance } from 'fastify';
import { VerifyEmailUseCase } from '@asciidocollab/domain';
import type { AuthErrorResponseDto, AuthSuccessResponseDto } from '@asciidocollab/shared';
import { registerLinkConfirmation } from '../../lib/link-confirmation';
import { signIn } from '../../lib/sign-in';

/**
 * Registers `POST /auth/verify-email`: a person who has the link sent to their address and enters the password of the
 * account confirms the address and is signed in. The link alone never activates an account.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function verifyEmailRoute(app: FastifyInstance): Promise<void> {
  registerLinkConfirmation(app, '/auth/verify-email', {
    limit: app.config.auth.emailVerification,
    confirm: (dependencies, input) =>
      new VerifyEmailUseCase({ ...dependencies, tokens: app.repos.emailVerificationToken }).execute(input),
    answer: async (account, request, reply) => {
      if (!(await signIn(request, account))) {
        return reply.status(401).send({
          error: { code: 'UNAUTHORIZED', message: 'Your account was changed. Sign in to continue.' },
        } satisfies AuthErrorResponseDto);
      }
      return reply.status(200).send({ message: 'Email verified' } satisfies AuthSuccessResponseDto);
    },
  });
}
