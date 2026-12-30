import Fastify from 'fastify';
import { RegisterUseCase, UserId } from '@asciidocollab/domain';
import { registerRoute } from '../../../src/routes/auth/register';
import * as startSessionModule from '../../../src/lib/start-session';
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
    auth: { registration: { rateLimitMax: 100, rateLimitWindow: 60_000 }, emailVerification: { required: true } },
  });
  app.register(registerRoute);
  return app;
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/register — the first administrator', () => {
  it('returns 401 without a session when the account was changed before the sign-in finished', async () => {
    jest.spyOn(RegisterUseCase.prototype, 'execute').mockResolvedValue({
      success: true,
      value: { isFirstUser: true, userId: UserId.create('550e8400-e29b-41d4-a716-446655440001'), passwordHash: 'hash' },
    });
    jest.spyOn(startSessionModule, 'startSession').mockResolvedValue(false);

    const app = buildTestServer();
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'user@example.com', password: 'Password1!', displayName: 'Test' },
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error.code).toBe('UNAUTHORIZED');
    await app.close();
  });
});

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
