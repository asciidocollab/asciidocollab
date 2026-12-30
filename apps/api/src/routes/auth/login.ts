import type { FastifyInstance } from 'fastify';
import { Email, LoginUseCase } from '@asciidocollab/domain';
import { requestContextFrom } from '../../lib/request-context';
import { requestLogger } from '../../lib/request-logger';
import { signIn } from '../../lib/sign-in';
import { signInRateLimit } from '../../lib/sign-in-rate-limit';
import type { LoginDto, AuthSuccessResponseDto, AuthErrorResponseDto } from '@asciidocollab/shared';

const INVALID_CREDENTIALS: AuthErrorResponseDto = {
  error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
};

/**
 * Registers the login route.
 *
 * Audit/telemetry is recorded inside `LoginUseCase` (the domain owns both the
 * recording and the constant-time window), so the route only authenticates,
 * sets the session, and responds.
 *
 * @param app - The Fastify instance to register the route on.
 */
export async function loginRoute(app: FastifyInstance): Promise<void> {
  app.post('/auth/login', {
    config: { rateLimit: signInRateLimit(app) },
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password'],
        properties: {
          email: { type: 'string', format: 'email', maxLength: 254 },
          password: { type: 'string', minLength: 1 },
        },
      },
    },
  }, async (request: import('fastify').FastifyRequest<{ Body: LoginDto }>, reply) => {
    const { email, password } = request.body;

    const useCase = new LoginUseCase(
      request.server.repos.user,
      request.server.services.passwordHasher,
      request.server.repos.auditLog,
      request.server.repos.authAttemptTelemetry,
      request.server.config.auth.emailVerification.required,
      requestLogger(request),
    );
    const result = await useCase.execute(
      Email.create(email),
      password,
      requestContextFrom(request),
      request.server.config.failedSignIn.coalesceWindowMinutes * 60_000,
    );

    if (!result.success) {
      return reply.status(401).send(INVALID_CREDENTIALS);
    }

    if (!(await signIn(request, result.value))) {
      return reply.status(401).send(INVALID_CREDENTIALS);
    }

    return reply.status(200).send({ message: 'Authenticated' } satisfies AuthSuccessResponseDto);
  });
}
