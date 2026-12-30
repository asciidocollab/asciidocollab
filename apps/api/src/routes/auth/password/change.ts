import type { FastifyInstance, FastifyRequest } from 'fastify';
import { UserId, ChangePasswordUseCase } from '@asciidocollab/domain';
import { buildPasswordPolicy } from '../../../services/password-policy';
import { requestContextFrom } from '../../../lib/request-context';
import { requestLogger } from '../../../lib/request-logger';
import '../../../types/session';
import type { ChangePasswordDto, AuthSuccessResponseDto, AuthErrorResponseDto } from '@asciidocollab/shared';

/** How long the answer to a password change waits for the mail about it. */
const MAIL_WAIT_MS = 5000;

/**
 * Mails the user that their password was changed. The change is already stored, so a mail server that
 * fails is only logged, and one that does not respond is waited for only briefly: answering with an
 * error, or not at all, would make the user try again with a password that no longer works. It is waited
 * for at all because the server stops only once every request is answered, so the mail still goes out.
 *
 * @param request - The request that changed the password.
 * @param userId - Whose password was changed.
 */
async function announcePasswordChange(request: FastifyRequest, userId: UserId): Promise<void> {
  const { repos, services, config } = request.server;
  const logFailure = (error: unknown) => {
    request.log.error(
      { err: error, userId: userId.value },
      'The password was changed, but the mail that says so could not be sent.',
    );
  };
  try {
    const user = await repos.user.findById(userId);
    if (!user) return;
    const { subject, html } = config.auth.email.templates.passwordChanged;
    const sent = services.emailSender.send(user.email.value, subject, html).catch(logFailure);
    let timer: NodeJS.Timeout | undefined;
    const waitedLongEnough = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, MAIL_WAIT_MS);
    });
    await Promise.race([sent, waitedLongEnough]);
    clearTimeout(timer);
  } catch (error) {
    logFailure(error);
  }
}

/**
 * Registers the password change route.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function passwordChangeRoute(app: FastifyInstance): Promise<void> {
  app.post<{ Body: ChangePasswordDto }>('/auth/password/change', {
    config: {
      rateLimit: {
        max: app.config.auth.passwordChange.rateLimitMax,
        timeWindow: app.config.auth.passwordChange.rateLimitWindow,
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
      request.server.agent.endAgentGrant,
      requestLogger(request),
    );

    const result = await useCase.execute(
      userId,
      currentPassword,
      newPassword,
      historyDepth,
      request.session.sessionId,
      requestContextFrom(request),
    );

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
