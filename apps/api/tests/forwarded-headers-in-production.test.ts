import path from 'node:path';
import { startTestContainer, stopTestContainer } from '@asciidocollab/testing';
import { loadConfig } from '../src/config';
import { buildServer } from '../src/index';
import { loginRoute } from '../src/routes/auth/login';
import { registerRoute } from '../src/routes/auth/register';
import { setupTestEnvironment } from './helpers/test-environment';

const SITE = 'https://docs.example.com';
const PROXY = '172.16.103.2';
const PERSON = { email: 'ana.keller@example.com', password: 'ValidP@ssw0rd123!' };

/** What an installation has to set. The limits and the cookie are those of the files with the settings. */
const INSTALLATION: Record<string, string | undefined> = {
  NODE_ENV: 'production',
  ASCIIDOCOLLAB_API_FRONTEND_URL: SITE,
  ASCIIDOCOLLAB_AGENT_INTERNAL_SECRET: 's'.repeat(32),
  ASCIIDOCOLLAB_GIT_CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
  ASCIIDOCOLLAB_AUTH_COOKIE_SECURE: undefined,
  ASCIIDOCOLLAB_AUTH_LOGIN_RATE_LIMIT_MAX: undefined,
  ASCIIDOCOLLAB_API_TRUST_PROXY: undefined,
};

function setEnvironment(variables: Record<string, string | undefined>): void {
  for (const [name, value] of Object.entries(variables)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

describe('forwarded headers with the settings of production', () => {
  const before = Object.fromEntries(Object.keys(INSTALLATION).map((name) => [name, process.env[name]]));
  let testContext: Awaited<ReturnType<typeof startTestContainer>>;
  let app: Awaited<ReturnType<typeof buildServer>> | undefined;

  /** Starts the API as an installation does that names the proxy it believes, or nobody. */
  async function start(trustProxy?: string) {
    setEnvironment({ ASCIIDOCOLLAB_API_TRUST_PROXY: trustProxy });
    loadConfig(path.resolve(__dirname, '../config'));
    app = await buildServer({ prisma: testContext.client });
    await app.register(loginRoute);
    await app.register(registerRoute);
    await app.ready();
    return app;
  }

  beforeAll(async () => {
    setupTestEnvironment();
    setEnvironment(INSTALLATION);
    testContext = await startTestContainer();
  });

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  afterAll(async () => {
    setEnvironment(before);
    await stopTestContainer(testContext);
  });

  it('the limit on signing in counts by the address that a request comes from', async () => {
    const server = await start();

    const answers: number[] = [];
    for (let attempt = 1; attempt <= 6; attempt++) {
      const response = await server.inject({
        method: 'POST',
        url: '/auth/login',
        remoteAddress: '203.0.113.7',
        headers: { origin: SITE, 'x-forwarded-for': `198.51.100.${attempt}`, 'x-forwarded-proto': 'https' },
        payload: { ...PERSON, password: 'wrong' },
      });
      answers.push(response.statusCode);
    }

    expect(answers).toEqual([401, 401, 401, 401, 401, 429]);
  });

  it('a request through a proxy that is not named is answered, and not sent back to the address it came by', async () => {
    const server = await start();

    const response = await server.inject({
      method: 'POST',
      url: '/auth/login',
      remoteAddress: PROXY,
      headers: { origin: SITE, host: 'docs.example.com', 'x-forwarded-proto': 'https' },
      payload: { ...PERSON, password: 'wrong' },
    });

    expect(response.statusCode).toBe(401);
  });

  it('signing in through a proxy that is named sets the session cookie', async () => {
    const server = await start(PROXY);
    const throughProxy = { remoteAddress: PROXY, headers: { origin: SITE, 'x-forwarded-proto': 'https', 'x-forwarded-for': '198.51.100.9' } };
    await server.inject({ method: 'POST', url: '/auth/register', ...throughProxy, payload: { ...PERSON, displayName: 'Ana Keller' } });

    const response = await server.inject({ method: 'POST', url: '/auth/login', ...throughProxy, payload: PERSON });

    expect(response.statusCode).toBe(200);
    expect(response.cookies).toEqual([expect.objectContaining({ name: 'sessionId', secure: true })]);
  });

  it('a session goes on with each request only when the proxy is named', async () => {
    const throughProxy = { remoteAddress: PROXY, headers: { origin: SITE, 'x-forwarded-proto': 'https' } };
    const renewed: boolean[] = [];
    for (const trustProxy of [PROXY, undefined]) {
      const server = await start(trustProxy);
      const signedIn = await server.inject({ method: 'POST', url: '/auth/login', ...throughProxy, payload: PERSON });
      const cookies = { sessionId: signedIn.cookies[0].value };

      const next = await server.inject({ method: 'GET', url: '/auth/login', ...throughProxy, cookies });

      renewed.push(next.cookies.some(({ name }) => name === 'sessionId'));
      await server.close();
    }

    expect(renewed).toEqual([true, false]);
  });
});
