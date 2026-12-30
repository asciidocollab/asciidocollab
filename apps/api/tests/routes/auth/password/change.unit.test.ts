import Fastify from 'fastify';
import { ChangePasswordUseCase, InvalidPasswordError, PasswordReuseError, UserId } from '@asciidocollab/domain';
import { PasswordAttempts } from '../../../../src/lib/password-attempts';
import { passwordChangeRoute } from '../../../../src/routes/auth/password/change';
import { decorateApp } from '../../../helpers/decorate-app';

/** What a test replaces in the server to make the notification fail. */
interface MailStubs {
  /** Reads the user the mail goes to. */
  findById?: jest.Mock;
  /** Sends the mail. */
  send?: jest.Mock;
}

function buildTestServer(stubs: MailStubs = {}, wrongPasswords = 100) {
  const ended: string[] = [];
  const logLines: string[] = [];
  const app = Fastify({ logger: { level: 'warn', stream: { write: (line: string) => logLines.push(line) } } });
  app.addHook('preHandler', (request, _reply, done) => {
    const { 'x-session': sessionId = 'own' } = request.headers;
    const destroy = async () => {
      if (!ended.includes(String(sessionId))) ended.push(String(sessionId));
    };
    Object.assign(request, { session: { userId: '550e8400-e29b-41d4-a716-446655440001', sessionId, destroy } });
    done();
  });
  app.decorate('passwordAttempts', new PasswordAttempts({ rateLimitMax: wrongPasswords, rateLimitWindow: 60_000 }));
  decorateApp(app, 'repos', {
    user: { findById: stubs.findById ?? jest.fn().mockResolvedValue(null) },
  });
  decorateApp(app, 'services', {
    passwordHasher: { hash: jest.fn(), verify: jest.fn() },
    breachChecker: { isBreached: jest.fn().mockResolvedValue(false) },
    emailSender: { send: stubs.send ?? jest.fn().mockResolvedValue(undefined) },
  });
  decorateApp(app, 'config', {
    auth: {
      passwordChange: { rateLimitMax: 100, rateLimitWindow: 60_000 },
      password: { historyDepth: 3 },
      email: { templates: { passwordChanged: { subject: 'changed', html: '<p>changed at {frontendUrl}</p>' } } },
    },
    api: { frontendUrl: 'https://docs.example.com' },
    failedSignIn: { coalesceWindowMinutes: 60 },
  });
  decorateApp(app, 'agent', { endAgentGrant: { revokeAllForUser: jest.fn().mockResolvedValue([]) } });
  app.register(passwordChangeRoute);
  return { app, logLines, ended };
}

function change(app: ReturnType<typeof buildTestServer>['app']) {
  return app.inject({
    method: 'POST',
    url: '/auth/password/change',
    payload: { currentPassword: 'OldP@ss1', newPassword: 'NewP@ss1' },
  });
}

/** Tries to change the password from one session. */
async function attemptFrom(app: ReturnType<typeof buildTestServer>['app'], session: string) {
  return app.inject({
    method: 'POST',
    url: '/auth/password/change',
    headers: { 'x-session': session },
    payload: { currentPassword: 'OldP@ss1', newPassword: 'NewP@ss1' },
  });
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/password/change (unit)', () => {
  it('ends a session that entered too many wrong passwords, and the owner can still change it from their own', async () => {
    const execute = jest.spyOn(ChangePasswordUseCase.prototype, 'execute').mockResolvedValue({
      success: false,
      error: new InvalidPasswordError('not right'),
    });
    const { app, ended } = buildTestServer({}, 1);
    const last = await attemptFrom(app, 'stolen');
    expect(last.json().error.code).toBe('INVALID_PASSWORD');
    expect(ended).toEqual(['stolen']);

    const refused = await attemptFrom(app, 'stolen');

    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('60');
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockResolvedValue({ success: true, value: { userId: UserId.create('550e8400-e29b-41d4-a716-446655440001') } });
    const own = await attemptFrom(app, 'own');
    expect(own.statusCode).toBe(200);
    expect(ended).toEqual(['stolen']);
  });

  it('does not count an attempt whose new password is refused', async () => {
    jest.spyOn(ChangePasswordUseCase.prototype, 'execute').mockResolvedValue({
      success: false,
      error: new PasswordReuseError('used before'),
    });
    const { app, ended } = buildTestServer({}, 1);
    await attemptFrom(app, 'own');

    const again = await attemptFrom(app, 'own');

    expect(again.json().error.code).toBe('PASSWORD_REUSE');
    expect(ended).toEqual([]);
  });

  it('returns 400 VALIDATION_ERROR for an unrecognised error type (default switch case)', async () => {
    jest.spyOn(ChangePasswordUseCase.prototype, 'execute').mockResolvedValue({
      success: false,
      error: Object.assign(new Error('some weird error'), { name: 'SomeUnknownError' }) as never,
    });

    const { app } = buildTestServer();
    const response = await app.inject({
      method: 'POST',
      url: '/auth/password/change',
      payload: { currentPassword: 'OldP@ss1', newPassword: 'NewP@ss1' },
    });

    expect(response.statusCode).toBe(400);
    expect(JSON.parse(response.body).error.code).toBe('VALIDATION_ERROR');
  });

  describe('once the password has changed', () => {
    const storedUser = { email: { value: 'reader@example.com' } };

    beforeEach(() => {
      jest.spyOn(ChangePasswordUseCase.prototype, 'execute').mockResolvedValue({
        success: true,
        value: { userId: UserId.create('550e8400-e29b-41d4-a716-446655440001') },
      });
    });

    it('sends the notification mail', async () => {
      const send = jest.fn().mockResolvedValue(undefined);
      const { app, logLines } = buildTestServer({ findById: jest.fn().mockResolvedValue(storedUser), send });

      const response = await change(app);

      expect(response.statusCode).toBe(200);
      expect(send).toHaveBeenCalledWith('reader@example.com', 'changed', '<p>changed at https://docs.example.com</p>');
      expect(logLines).toEqual([]);
    });

    it('sends nothing when the user is gone by then', async () => {
      const send = jest.fn();
      const { app, logLines } = buildTestServer({ findById: jest.fn().mockResolvedValue(null), send });

      const response = await change(app);

      expect(response.statusCode).toBe(200);
      expect(send).not.toHaveBeenCalled();
      expect(logLines).toEqual([]);
    });

    it.each([
      ['rejects', jest.fn().mockRejectedValue(new Error('connect ECONNREFUSED'))],
      ['throws', jest.fn(() => { throw new Error('connect ECONNREFUSED'); })],
    ])('answers with success and logs the failure when the mail sender %s', async (_how, send) => {
      const { app, logLines } = buildTestServer({ findById: jest.fn().mockResolvedValue(storedUser), send });

      const response = await change(app);

      expect(response.statusCode).toBe(200);
      expect(JSON.parse(response.body)).toEqual({ message: 'Password changed' });
      expect(logLines).toHaveLength(1);
      expect(JSON.parse(logLines[0])).toMatchObject({
        err: { message: 'connect ECONNREFUSED' },
        userId: '550e8400-e29b-41d4-a716-446655440001',
      });
    });

    it('answers with success and logs it when the address cannot be read', async () => {
      const send = jest.fn();
      const { app, logLines } = buildTestServer({
        findById: jest.fn().mockRejectedValue(new Error('database is gone')),
        send,
      });

      const response = await change(app);

      expect(response.statusCode).toBe(200);
      expect(send).not.toHaveBeenCalled();
      expect(JSON.parse(logLines[0])).toMatchObject({ err: { message: 'database is gone' } });
    });
  });
});
