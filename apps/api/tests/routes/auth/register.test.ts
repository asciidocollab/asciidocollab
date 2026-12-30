import Fastify from 'fastify';
import { RegisterUseCase } from '@asciidocollab/domain';
import { registerRoute } from '../../../src/routes/auth/register';
import { decorateApp } from '../../helpers/decorate-app';

function buildTestServer() {
  const app = Fastify();
  decorateApp(app, 'repos', {
    user: { findByEmail: jest.fn(), save: jest.fn() },
    systemSetting: { get: jest.fn() },
    emailVerificationToken: { save: jest.fn() },
  });
  decorateApp(app, 'services', {
    commonPasswordChecker: { isCommon: jest.fn() },
    breachChecker: { isBreached: jest.fn() },
    passwordHasher: { hash: jest.fn() },
    tokenGenerator: { generateEmailVerificationToken: jest.fn() },
    emailVerificationNotifier: { sendVerificationEmail: jest.fn() },
  });
  decorateApp(app, 'config', {
    auth: { registration: { rateLimitMax: 100, rateLimitWindow: 60_000 } },
  });
  app.register(registerRoute);
  return app;
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/register — self-registration', () => {
  it('returns 202 and asks to look for the mail, without saying whether there is one', async () => {
    jest.spyOn(RegisterUseCase.prototype, 'execute').mockResolvedValue({
      success: true,
      value: { isFirstUser: false },
    });

    const app = buildTestServer();
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'user@example.com', password: 'Password1!', displayName: 'Test' },
    });

    expect(response.statusCode).toBe(202);
    expect(JSON.parse(response.body)).toEqual({
      message: 'If this address is not yet registered, you will receive a verification link.',
      requiresEmailVerification: true,
    });
  });
});
