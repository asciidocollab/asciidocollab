import { buildServer } from '../src/index';
import { registerRoute } from '../src/routes/auth/register';
import { startTestContainer, stopTestContainer } from '@asciidocollab/testing';
import { setupTestEnvironment } from './helpers/test-environment';

type Server = Awaited<ReturnType<typeof buildServer>>;

function register(app: Server, email: string, password: string) {
  return app.inject({ method: 'POST', url: '/auth/register', payload: { email, password, displayName: 'Test User' } });
}

describe('Registration', () => {
  let app: Server;
  let testContext: Awaited<ReturnType<typeof startTestContainer>>;

  beforeAll(async () => {
    setupTestEnvironment();
    process.env.ASCIIDOCOLLAB_AUTH_REGISTER_RATE_MAX = '100';
    process.env.ASCIIDOCOLLAB_AUTH_REGISTER_RATE_WINDOW = '60000';

    testContext = await startTestContainer();
    app = await buildServer({ prisma: testContext.client });
    await app.register(registerRoute);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await stopTestContainer(testContext);
  });

  // Validation tests run BEFORE any user is created (hasAny() returns false)
  test('invalid email returns 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'not-an-email', password: 'ValidP@ssw0rd123!', displayName: 'Test User' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
  });

  test('weak password returns 400', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `weak-${Date.now()}@example.com`, password: 'short', displayName: 'Test User' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('VALIDATION_ERROR');
  });

  test('register with valid data returns 201', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `test-${Date.now()}@example.com`, password: 'ValidP@ssw0rd123!', displayName: 'Test User' },
    });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ message: 'Account created' });
  });

  test('second registration attempt returns 403 REGISTRATION_CLOSED', async () => {
    const second = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: `new-${Date.now()}@example.com`, password: 'OtherP@ssw0rd456!', displayName: 'Test User 2' },
    });
    expect(second.statusCode).toBe(403);
    expect(second.json().error.code).toBe('REGISTRATION_CLOSED');
  });

  describe('with open registration', () => {
    beforeAll(async () => {
      await app.repos.systemSetting.set('openRegistration', 'true');
      await register(app, 'taken@example.com', 'ValidP@ssw0rd123!');
    });

    test.each([['ValidP@ssw0rd123!', 202], ['short', 400]])(
      'gives the same answer for a taken and a new address with the password %s',
      async (password, status) => {
        const taken = await register(app, 'taken@example.com', password);
        const fresh = await register(app, `fresh-${status}@example.com`, password);

        expect(taken.statusCode).toBe(status);
        expect(fresh.statusCode).toBe(status);
        expect(taken.body).toBe(fresh.body);
        expect(Object.keys(taken.headers).toSorted()).toEqual(Object.keys(fresh.headers).toSorted());
      },
    );

    test('gives the same answer to two registrations of a new address at once', async () => {
      const answers = await Promise.all([1, 2].map(() => register(app, 'twice@example.com', 'ValidP@ssw0rd123!')));

      expect(answers.map(({ statusCode }) => statusCode)).toEqual([202, 202]);
      expect(answers[0].body).toBe(answers[1].body);
    });
  });
});
