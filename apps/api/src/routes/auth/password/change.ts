import type { FastifyInstance, FastifyRequest } from 'fastify';
import { UserId, ChangePasswordUseCase } from '@asciidocollab/domain';
import { withPasswordAttempt } from '../../../lib/password-attempts';
import { buildPasswordPolicy } from '../../../services/password-policy';
import { requestContextFrom } from '../../../lib/request-context';
import { withFrontendUrl } from '../../../lib/mail-template';
import { requestLogger } from '../../../lib/request-logger';
import '../../../types/session';
import type { ChangePasswordDto, AuthSuccessResponseDto, AuthErrorResponseDto } from '@asciidocollab/shared';

/**
 * Mails the user that their password was changed. The change is already stored, so a mail that cannot be
 * sent is only logged: answering with an error would make the user try again with a password that no
 * longer works.
 *
 * @param request - The request that changed the password.
 * @param userId - Whose password was changed.
 */
async function announcePasswordChange(request: FastifyRequest, userId: UserId): Promise<void> {
  const { repos, services, config } = request.server;
  try {
    const user = await repos.user.findById(userId);
    if (!user) return;
    const { subject, html } = withFrontendUrl(config.auth.email.templates.passwordChanged, config.api.frontendUrl);
    await services.emailSender.send(user.email.value, subject, html);
  } catch (error) {
    request.log.error(
      { err: error, userId: userId.value },
      'The password was changed, but the mail that says so could not be sent.',
    );
  }
}

/**
 * Registers `POST /auth/password/change`: a signed-in person replaces their password, for which they enter the current
 * one. Requests are limited per address they come from. Wrong passwords are counted by {@link withPasswordAttempt}.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function passwordChangeRoute(app: FastifyInstance): Promise<void> {
  const limit = app.config.auth.passwordChange;

  app.post<{ Body: ChangePasswordDto }>('/auth/password/change', {
    config: {
      rateLimit: {
        max: limit.rateLimitMax,
        timeWindow: limit.rateLimitWindow,
      },
    },
    schema: {
      body: {
        type: 'object',
        required: ['currentPassword', 'newPassword'],
        properties: {
          currentPassword: { type: 'string', minLength: 1 },
          newPassword: { type: 'string', minLength: 1 },
        },
      },
    },
  }, async (request, reply) => {
    if (!request.session.userId) {
      return reply.status(401).send({
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      } satisfies AuthErrorResponseDto);
    }

    const userId = UserId.create(request.session.userId);
    const { currentPassword, newPassword } = request.body;

    const historyDepth = app.config.auth.password.historyDepth;

    const useCase = new ChangePasswordUseCase(
      request.server.repos.user,
      request.server.services.passwordHasher,
      buildPasswordPolicy(),
      request.server.services.breachChecker,
      request.server.repos.auditLog,
      request.server.repos.session,
      request.server.repos.emailChangeToken,
      request.server.repos.passwordResetToken,
      request.server.agent.endAgentGrant,
      request.server.repos.authAttemptTelemetry,
      request.server.config.failedSignIn.coalesceWindowMinutes * 60_000,
      requestLogger(request),
    );

    const result = await withPasswordAttempt(request, reply, () => useCase.execute(
      userId,
      currentPassword,
      newPassword,
      historyDepth,
      request.session.sessionId,
      requestContextFrom(request),
    ));

    if (!result.success) {
      let code: string;
      switch (result.error.name) {
        case 'ValidationError': {
          code = 'VALIDATION_ERROR';
          break;
        }
        case 'InvalidPasswordError': {
          code = 'INVALID_PASSWORD';
          break;
        }
        case 'PasswordReuseError': {
          code = 'PASSWORD_REUSE';
          break;
        }
        default: {
          code = 'VALIDATION_ERROR';
          break;
        }
      }
      return reply.status(400).send({
        error: { code, message: result.error.message },
      } satisfies AuthErrorResponseDto);
    }

    await announcePasswordChange(request, userId);

    return reply.status(200).send({ message: 'Password changed' } satisfies AuthSuccessResponseDto);
  });
}
