import Fastify from 'fastify';
import { ChangePasswordUseCase, UserId } from '@asciidocollab/domain';
import { passwordChangeRoute } from '../../../../src/routes/auth/password/change';
import { decorateApp } from '../../../helpers/decorate-app';

/** What a test replaces in the server to make the notification fail. */
interface MailStubs {
  /** Reads the user the mail goes to. */
  findById?: jest.Mock;
  /** Sends the mail. */
  send?: jest.Mock;
}

function buildTestServer(stubs: MailStubs = {}) {
  const logLines: string[] = [];
  const app = Fastify({ logger: { level: 'warn', stream: { write: (line: string) => logLines.push(line) } } });
  app.addHook('preHandler', (request, _reply, done) => {
    (request as never as { session: { userId: string } }).session = {
      userId: '550e8400-e29b-41d4-a716-446655440001',
    };
    done();
  });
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
      email: { templates: { passwordChanged: { subject: 'changed', html: '<p>changed</p>' } } },
    },
  });
  decorateApp(app, 'agent', { endAgentGrant: { revokeAllForUser: jest.fn().mockResolvedValue([]) } });
  app.register(passwordChangeRoute);
  return { app, logLines };
}

/** Lets everything run that is not waiting for a timer. */
async function settle() {
  for (let turn = 0; turn < 20; turn += 1) await new Promise((resolve) => setImmediate(resolve));
}

function change(app: ReturnType<typeof buildTestServer>['app']) {
  return app.inject({
    method: 'POST',
    url: '/auth/password/change',
    payload: { currentPassword: 'OldP@ss1', newPassword: 'NewP@ss1' },
  });
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/password/change (unit)', () => {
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
      expect(send).toHaveBeenCalledWith('reader@example.com', 'changed', '<p>changed</p>');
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

    describe('with a mail server that takes its time', () => {
      beforeEach(() => {
        jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'queueMicrotask'] });
      });
      afterEach(() => {
        jest.useRealTimers();
      });

      it('answers after five seconds when it does not respond', async () => {
        const send = jest.fn(() => new Promise<void>(() => {}));
        const { app } = buildTestServer({ findById: jest.fn().mockResolvedValue(storedUser), send });
        const answered = jest.fn();
        const response = change(app).then((answer) => {
          answered(answer.statusCode);
        });

        await settle();
        jest.advanceTimersByTime(4999);
        await settle();
        expect(send).toHaveBeenCalledTimes(1);
        expect(answered).not.toHaveBeenCalled();

        jest.advanceTimersByTime(1);
        await response;
        expect(answered).toHaveBeenCalledWith(200);
      });

      it('answers as soon as the mail is sent', async () => {
        const waiting: (() => void)[] = [];
        const send = jest.fn(() => new Promise<void>((resolve) => { waiting.push(resolve); }));
        const { app } = buildTestServer({ findById: jest.fn().mockResolvedValue(storedUser), send });
        const response = change(app).then((answer) => answer.statusCode);

        await settle();
        expect(waiting).toHaveLength(1);
        waiting[0]();
        expect(await response).toBe(200);
        expect(jest.getTimerCount()).toBe(0);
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
