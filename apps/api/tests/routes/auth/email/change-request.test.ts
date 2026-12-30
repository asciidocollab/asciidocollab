import Fastify from 'fastify';
import { Email, InvalidPasswordError, RequestEmailChangeUseCase } from '@asciidocollab/domain';
import { PasswordAttempts } from '../../../../src/lib/password-attempts';
import { emailChangeRequestRoute } from '../../../../src/routes/auth/email/change-request';
import { decorateApp } from '../../../helpers/decorate-app';

const ANA = '550e8400-e29b-41d4-a716-446655440031';
const BEN = '550e8400-e29b-41d4-a716-446655440032';
const PAYLOAD = { newEmail: 'new@example.com', currentPassword: 'CurrentP@ssw0rd1!' };

/**
 * A server where the header `x-user` names who is signed in and `x-session` where. It takes this many wrong passwords per
 * session, and this many requests per account and window. The ports work, with one password for every account.
 */
function server({ wrongPasswords = 100, rateLimitMax = 100 } = {}) {
  const ended: string[] = [];
  const app = Fastify();
  const ports = {
    findById: jest.fn().mockResolvedValue({ email: Email.create('old@example.com'), passwordHash: 'hash' }),
    deleteLinks: jest.fn().mockResolvedValue(undefined),
    notice: jest.fn().mockResolvedValue(undefined),
    link: jest.fn().mockResolvedValue(undefined),
  };
  app.decorate('passwordAttempts', new PasswordAttempts({ rateLimitMax: wrongPasswords, rateLimitWindow: 60_000 }));
  decorateApp(app, 'repos', {
    user: { findById: ports.findById, findByEmail: jest.fn().mockResolvedValue(null) },
    emailChangeToken: { deleteByUserId: ports.deleteLinks, save: jest.fn().mockResolvedValue(undefined) },
    authAttemptTelemetry: { record: jest.fn().mockResolvedValue(undefined) },
  });
  decorateApp(app, 'services', {
    passwordHasher: { verify: jest.fn(async (_hash: string, plain: string) => plain === PAYLOAD.currentPassword) },
    tokenGenerator: {
      generatePasswordResetToken: jest.fn(() => ({ token: 'raw', hashedToken: 'hashed', expiresAt: new Date(Date.now() + 60_000) })),
    },
    emailChangeNotifier: { sendChangeRequestedNotice: ports.notice, sendConfirmationEmail: ports.link },
  });
  decorateApp(app, 'config', {
    auth: { emailChangeRequest: { rateLimitMax, rateLimitWindow: 60_000 } },
    failedSignIn: { coalesceWindowMinutes: 60 },
  });
  app.addHook('onRequest', async (request) => {
    const { 'x-user': userId, 'x-session': sessionId = userId } = request.headers;
    const destroy = async () => {
      if (!ended.includes(String(sessionId))) ended.push(String(sessionId));
    };
    Object.assign(request, { session: { userId, sessionId, destroy } });
  });
  app.register(emailChangeRequestRoute);
  const ask = (user: string, payload: object = PAYLOAD, session = user) =>
    app.inject({ method: 'POST', url: '/auth/email/change-request', headers: { 'x-user': user, 'x-session': session }, payload });
  return { ports, ask, ended };
}

/** The same server, where asking for a change always ends like this. */
function serverThat(outcome: Awaited<ReturnType<RequestEmailChangeUseCase['execute']>>, wrongPasswords = 100) {
  const execute = jest.spyOn(RequestEmailChangeUseCase.prototype, 'execute').mockResolvedValue(outcome);
  return { execute, ...server({ wrongPasswords }) };
}

afterEach(() => jest.restoreAllMocks());

describe('POST /auth/email/change-request', () => {
  it('passes the password on with the address', async () => {
    const { execute, ask } = serverThat({ success: true, value: undefined });

    const response = await ask(ANA);

    expect(response.statusCode).toBe(200);
    expect(execute).toHaveBeenCalledWith(expect.objectContaining({ ...PAYLOAD, windowSizeMs: 3_600_000 }));
  });

  it.each([
    ['no password', { newEmail: PAYLOAD.newEmail }],
    ['an empty password', { ...PAYLOAD, currentPassword: '' }],
    ['an address that is too long to be one', { ...PAYLOAD, newEmail: `${'a'.repeat(243)}@example.com` }],
  ])('answers 400 to %s', async (_what, payload) => {
    const { execute, ask } = serverThat({ success: true, value: undefined });

    const response = await ask(ANA, payload);

    expect(response.statusCode).toBe(400);
    expect(execute).not.toHaveBeenCalled();
  });

  it('ends a session that entered too many wrong passwords, and the owner can still ask from their own', async () => {
    const { execute, ask, ended } = serverThat({ success: false, error: new InvalidPasswordError('not right') }, 1);
    const last = await ask(ANA, PAYLOAD, 'stolen');
    expect(last.json().error.code).toBe('INVALID_PASSWORD');
    expect(ended).toEqual(['stolen']);

    const refused = await ask(ANA, PAYLOAD, 'stolen');

    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('60');
    expect(execute).toHaveBeenCalledTimes(1);
    execute.mockResolvedValue({ success: true, value: undefined });
    const own = await ask(ANA, PAYLOAD, 'own');
    expect(own.statusCode).toBe(200);
    expect(ended).toEqual(['stolen']);
  });

  it('takes a limited number of requests that send mail for one account, and ends no session', async () => {
    const { ports, ask, ended } = server({ wrongPasswords: 1, rateLimitMax: 1 });
    await ask(ANA, PAYLOAD, 'first');

    const refused = await ask(ANA, PAYLOAD, 'second');
    await ask(ANA, PAYLOAD, 'second');

    expect(refused.statusCode).toBe(429);
    expect(ports.link.mock.calls).toEqual([[PAYLOAD.newEmail, 'raw']]);
    expect(ended).toEqual([]);
    const other = await ask(BEN);
    expect(other.statusCode).toBe(200);
  });

  it.each<[string, (ports: ReturnType<typeof server>['ports']) => void, object, number]>([
    ['a wrong password', () => {}, { ...PAYLOAD, currentPassword: 'wrong' }, 400],
    ['a request that fails before a mail is sent', ({ findById }) => void findById.mockRejectedValueOnce(new Error('database down')), PAYLOAD, 500],
  ])('does not count %s among the requests of the account', async (_what, prepare, payload, status) => {
    const { ports, ask } = server({ rateLimitMax: 1 });
    prepare(ports);
    const first = await ask(ANA, payload);
    expect(first.statusCode).toBe(status);

    const next = await ask(ANA);

    expect(next.statusCode).toBe(200);
    expect(ports.link).toHaveBeenCalledTimes(1);
  });

  it.each<[string, (ports: ReturnType<typeof server>['ports']) => void, number]>([
    ['fails after the old address was told', ({ deleteLinks }) => void deleteLinks.mockRejectedValueOnce(new Error('database down')), 500],
    ['could not deliver the link', ({ link }) => void link.mockRejectedValueOnce(new Error('mail server down')), 200],
  ])('counts a request that %s, and keeps the session', async (_how, prepare, status) => {
    const { ports, ask, ended } = server({ wrongPasswords: 1, rateLimitMax: 1 });
    prepare(ports);
    const first = await ask(ANA);
    expect(first.statusCode).toBe(status);

    const next = await ask(ANA);

    expect(next.statusCode).toBe(429);
    expect(ports.notice).toHaveBeenCalledTimes(1);
    expect(ended).toEqual([]);
  });

  it('passes a failure on that is not about the mail', async () => {
    const { execute, ask } = serverThat({ success: true, value: undefined });
    execute.mockRejectedValue(new Error('database down'));

    const response = await ask(ANA);

    expect(response.statusCode).toBe(500);
  });
});
