import { randomUUID } from 'node:crypto';
import { Email, Timestamps, User, UserId } from '@asciidocollab/domain';
import { StubEmailSender } from '@asciidocollab/infrastructure';
import { startTestContainer, stopTestContainer } from '@asciidocollab/testing';
import { buildServer, registerAllRoutes } from '../src/index';
import { setupTestEnvironment } from './helpers/test-environment';

const PASSWORD = 'ValidP@ssw0rd123!';
const NEW_PASSWORD = 'ChangedP@ssw0rd456!';

/** The request headers of one signed-in browser: its session cookie. */
type SignedIn = Record<'cookie', string>;

/** The answer to a request. */
type Answer = Awaited<ReturnType<Awaited<ReturnType<typeof buildServer>>['inject']>>;

async function statusOf(answer: Promise<Answer>): Promise<number> {
  const { statusCode } = await answer;
  return statusCode;
}

async function jsonOf(answer: Promise<Answer>) {
  const response = await answer;
  return response.json();
}

/** What an answer says, without the headers that count or date requests. */
const said = ({ statusCode, body, headers }: Answer) =>
  ({ statusCode, body, headerNames: Object.keys(headers).toSorted() });

describe('Email verification', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let testContext: Awaited<ReturnType<typeof startTestContainer>>;
  let send: jest.SpyInstance<Promise<void>, [to: string, subject: string, html: string]>;

  beforeAll(async () => {
    setupTestEnvironment();
    process.env.ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_RATE_LIMIT_MAX = '100';
    testContext = await startTestContainer();
    app = await buildServer({ prisma: testContext.client });
    await registerAllRoutes(app);
    await app.ready();
    await createUser('admin@example.com', true, true);
    await app.repos.systemSetting.set('openRegistration', 'true');
  });

  beforeEach(() => {
    app.config.auth.emailVerification.required = true;
    send = jest.spyOn(StubEmailSender.prototype, 'send').mockResolvedValue();
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(async () => {
    await app.close();
    await stopTestContainer(testContext);
  });

  async function createUser(address: string, emailVerified: boolean, isAdmin = false): Promise<User> {
    const user = new User(
      UserId.create(randomUUID()), Email.create(address), 'Test User', await app.services.passwordHasher.hash(PASSWORD),
      [], null, null, isAdmin, new Timestamps(), emailVerified, 'SELF_REGISTERED',
    );
    await app.repos.user.save(user);
    return user;
  }

  const post = (url: string, payload: object, headers: Partial<SignedIn> = {}) =>
    app.inject({ method: 'POST', url, payload, headers });
  const get = (url: string, headers: Partial<SignedIn> = {}) => app.inject({ method: 'GET', url, headers });
  const register = (email: string) => post('/auth/register', { email, password: PASSWORD, displayName: 'Ana' });
  const ask = (email: string) => post('/auth/resend-verification', { email });
  const verify = (token: string, password = PASSWORD) => post('/auth/verify-email', { token, password });
  const signIn = (email: string, password = PASSWORD) => post('/auth/login', { email, password });

  async function signedIn(email: string): Promise<SignedIn> {
    const response = await signIn(email);
    expect(response.statusCode).toBe(200);
    return { cookie: `${response.cookies[0]?.name}=${response.cookies[0]?.value}` };
  }

  /** The token in the last mail that was sent to an address. */
  function mailedToken(address: string): string {
    const html = send.mock.calls.findLast(([to]) => to === address)?.[2] ?? '';
    const token = /token=([^"&\s<]+)/.exec(html)?.[1];
    if (token === undefined) throw new Error(`no link was sent to ${address}`);
    return token;
  }

  describe('while it is required', () => {
    test('somebody who registers an address and signs in learns nothing about it', async () => {
      await createUser('taken@example.com', true);
      const registrations = [await register('taken@example.com'), await register('free@example.com')];
      // The password of the registration, which is not the one of the account that was there before.
      const owner = await userOf('taken@example.com');
      await app.repos.user.save(owner.with({ passwordHash: await app.services.passwordHasher.hash(NEW_PASSWORD) }));

      const signIns = [await signIn('taken@example.com'), await signIn('free@example.com'), await signIn('nobody@example.com')];

      expect(said(registrations[1])).toEqual(said(registrations[0]));
      expect(signIns.map(({ statusCode }) => statusCode)).toEqual([401, 401, 401]);
      expect(signIns[0].json().error.code).toBe('INVALID_CREDENTIALS');
      expect(said(signIns[1])).toEqual(said(signIns[0]));
      expect(said(signIns[2])).toEqual(said(signIns[0]));
      expect(signIns.flatMap(({ cookies }) => cookies)).toEqual([]);
    });

    test('the link and the password together confirm the address and sign the person in', async () => {
      await register('together@example.com');

      const verified = await verify(mailedToken('together@example.com'));

      expect(verified.statusCode).toBe(200);
      expect(verified.json()).toEqual({ message: 'Email verified' });
      const headers = { cookie: `${verified.cookies[0]?.name}=${verified.cookies[0]?.value}` };
      expect(await jsonOf(get('/auth/me', headers))).toMatchObject({ email: 'together@example.com', emailVerified: true });
      const { id } = await userOf('together@example.com');
      const audits = await app.prisma.auditLog.findMany({ where: { userId: id.value }, orderBy: { timestamp: 'asc' } });
      expect(audits.map(({ action }) => action)).toEqual(['auth.registered', 'auth.email_verified', 'auth.signed_in']);
    });

    test('any password that registering accepts confirms the address, however long it is', async () => {
      const password = `${PASSWORD}${'long '.repeat(400)}`;
      expect(await statusOf(post('/auth/register', { email: 'long@example.com', password, displayName: 'Ana' }))).toBe(202);

      expect(await statusOf(verify(mailedToken('long@example.com'), password))).toBe(200);
    });

    test('opening the link does nothing', async () => {
      await register('opened@example.com');
      const token = mailedToken('opened@example.com');

      expect(await statusOf(get(`/auth/verify-email?token=${token}`))).toBe(404);

      expect(await userOf('opened@example.com')).toMatchObject({ emailVerified: false });
      expect(await statusOf(verify(token))).toBe(200);
    });

    test('the owner of an address does not activate the account somebody else registered with it', async () => {
      await register('victim@example.com');
      const token = mailedToken('victim@example.com');

      const refused = await verify(token, 'MyOwnP@ssw0rd1!');

      expect(refused.statusCode).toBe(401);
      expect(refused.json().error.code).toBe('INVALID_PASSWORD');
      expect(refused.cookies).toEqual([]);
      expect(await userOf('victim@example.com')).toMatchObject({ emailVerified: false });
      expect(await statusOf(signIn('victim@example.com'))).toBe(401);
      expect(await app.prisma.authAttemptTelemetry.count({ where: { identifier: 'victim@example.com' } })).toBe(1);
      // The link was not used up.
      expect(await statusOf(verify(token))).toBe(200);
    });

    test('a link takes a limited number of attempts, from however many addresses', async () => {
      await register('guessed@example.com');
      const token = mailedToken('guessed@example.com');
      const guess = (index: number, password: string) => app.inject({
        method: 'POST', url: '/auth/verify-email', payload: { token, password }, remoteAddress: `198.51.100.${index}`,
      });
      for (let index = 0; index < 100; index += 1) expect(await statusOf(guess(index, `guess ${index}`))).toBe(401);

      const refused = await guess(200, PASSWORD);

      expect(refused.statusCode).toBe(429);
      expect(Number(refused.headers['retry-after'])).toBeGreaterThan(0);
      expect(await userOf('guessed@example.com')).toMatchObject({ emailVerified: false });
    });

    test.each([[{}], [{ token: 'only' }], [{ password: PASSWORD }], [{ token: '', password: PASSWORD }]])('refuses %j', async (payload) => {
      expect(await statusOf(post('/auth/verify-email', payload))).toBe(400);
    });

    test('the link lets a new person sign in', async () => {
      await register('new@example.com');
      const token = mailedToken('new@example.com');

      expect(await statusOf(verify(token))).toBe(200);

      expect(await statusOf(signIn('new@example.com'))).toBe(200);
      expect(await statusOf(verify(token))).toBe(400);
    });

    test('a password reset gives the account to the owner of the address, whoever registered it', async () => {
      await register('owner@example.com');
      await post('/auth/password/reset/request', { email: 'owner@example.com' });

      const reset = await post('/auth/password/reset', { token: mailedToken('owner@example.com'), newPassword: NEW_PASSWORD });

      expect(reset.statusCode).toBe(200);
      expect(await statusOf(signIn('owner@example.com', PASSWORD))).toBe(401);
      expect(await statusOf(signIn('owner@example.com', NEW_PASSWORD))).toBe(200);
    });
  });

  describe('while it is not required', () => {
    beforeEach(() => {
      app.config.auth.emailVerification.required = false;
    });

    test('a new account works at once, and stays marked as unverified', async () => {
      const registered = await register('at-once@example.com');
      const headers = await signedIn('at-once@example.com');

      expect(registered.statusCode).toBe(202);
      expect(registered.json()).toEqual({
        message: 'If this address was not yet registered, you can now sign in.',
        requiresEmailVerification: false,
      });
      expect(send).not.toHaveBeenCalled();
      expect(await jsonOf(get('/auth/me', headers))).toMatchObject({ email: 'at-once@example.com', emailVerified: true });
      expect(await jsonOf(get('/auth/session-status', headers))).toMatchObject({ authenticated: true, emailVerified: true });
      const { users } = await jsonOf(get('/admin/users', await signedIn('admin@example.com')));
      expect(users).toContainEqual(expect.objectContaining({ email: 'at-once@example.com', emailVerified: false }));
    });

    test('a registration gives the same answer for a taken and a new address', async () => {
      await createUser('taken-too@example.com', true);

      expect(said(await register('taken-too@example.com'))).toEqual(said(await register('free-too@example.com')));
    });

    test('requiring it again reaches the people who are signed in, until they follow a link', async () => {
      await register('later@example.com');
      const headers = await signedIn('later@example.com');
      expect(await statusOf(get('/auth/me', headers))).toBe(200);

      app.config.auth.emailVerification.required = true;

      const refused = await get('/auth/me', headers);
      expect(refused.statusCode).toBe(403);
      expect(refused.json().error.code).toBe('EMAIL_NOT_VERIFIED');
      expect(await jsonOf(get('/auth/session-status', headers))).toMatchObject({ emailVerified: false });
      expect(await statusOf(signIn('later@example.com'))).toBe(401);

      await ask('later@example.com');
      await verify(mailedToken('later@example.com'));
      expect(await statusOf(get('/auth/me', headers))).toBe(200);
    });
  });

  describe('mail that anybody can have sent to an address', () => {
    test.each([
      ['a confirmation link', '/auth/resend-verification', 202],
      ['a password-reset link', '/auth/password/reset/request', 200],
    ])('%s goes to one address a limited number of times, and nobody is told', async (what, url, status) => {
      const name = what.split(' ')[1];
      await createUser(`${name}@example.com`, false);
      const answers: Awaited<ReturnType<typeof post>>[] = [];

      for (let index = 0; index < 6; index += 1) answers.push(await post(url, { email: `${name}@example.com` }));
      const startedAt = Date.now();
      answers.push(await post(url, { email: `${name.toUpperCase()}@EXAMPLE.com` }));

      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(495);
      expect(answers.map(({ statusCode }) => statusCode)).toEqual(answers.map(() => status));
      expect(answers.map((answer) => said(answer))).toEqual(answers.map(() => said(answers[0])));
      expect(send).toHaveBeenCalledTimes(5);
      // Another address still gets its mail.
      await createUser(`other-${name}@example.com`, false);
      await post(url, { email: `other-${name}@example.com` });
      expect(send).toHaveBeenCalledTimes(6);
    });
  });

  describe('asking for another link', () => {
    test('works signed out, and gives the same answer whatever the address and the setting', async () => {
      await createUser('verified@example.com', true);
      await createUser('unverified@example.com', false);

      const answers: ReturnType<typeof said>[] = [];
      for (const required of [true, false]) {
        app.config.auth.emailVerification.required = required;
        for (const name of ['verified', 'unverified', 'unknown']) {
          const startedAt = Date.now();
          answers.push(said(await ask(`${name}@example.com`)));
          expect(Date.now() - startedAt).toBeGreaterThanOrEqual(495);
        }
      }

      expect(answers[0].statusCode).toBe(202);
      expect(answers).toEqual(answers.map(() => answers[0]));
      expect(send.mock.calls.map(([to]) => to)).toEqual(['unverified@example.com']);
    });

    test('keeps the first link, and following either one uses up both', async () => {
      await register('two-links@example.com');
      const first = mailedToken('two-links@example.com');
      await ask('two-links@example.com');
      const second = mailedToken('two-links@example.com');

      expect(second).not.toBe(first);
      expect(await statusOf(verify(first))).toBe(200);
      expect(await statusOf(verify(second))).toBe(400);
    });

    test.each([[{}], [{ email: 'not-an-address' }]])('refuses %j', async (payload) => {
      const response = await post('/auth/resend-verification', payload);

      expect(response.statusCode).toBe(400);
    });
  });

  test.each([true, false])('the public registration status says whether it is required: %s', async (required) => {
    app.config.auth.emailVerification.required = required;

    const response = await get('/auth/open-registration-status');

    expect(response.json()).toEqual({ openRegistration: true, emailVerificationRequired: required });
  });

  async function userOf(address: string): Promise<User> {
    const user = await app.repos.user.findByEmail(Email.create(address));
    if (!user) throw new Error(`nobody has ${address}`);
    return user;
  }
});
