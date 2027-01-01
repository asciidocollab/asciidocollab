import Fastify from 'fastify';
import { originCheckPlugin } from '../../src/plugins/origin-check';
import { installAgentInternalSecretGuard } from '../../src/plugins/agent-internal-secret';
import { FailedAuthenticationLimiter, installAgentRateLimit } from '../../src/plugins/agent-rate-limit';
import { rateLimitPluginWrapped } from '../../src/plugins/rate-limit';
import { decorateApp } from '../helpers/decorate-app';

const ALLOWED_ORIGIN = 'http://localhost:3000';

async function buildTestApp(): Promise<ReturnType<typeof Fastify>> {
  const app = Fastify();
  process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = ALLOWED_ORIGIN;
  await app.register(originCheckPlugin);
  app.post('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
  app.patch('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
  app.delete('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
  app.get('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
  await app.ready();
  return app;
}

describe('originCheckPlugin', () => {
  let app: Awaited<ReturnType<typeof buildTestApp>>;
  let originalNodeEnvironment: string | undefined;

  beforeAll(async () => {
    originalNodeEnvironment = process.env.NODE_ENV;
    // Enable origin check enforcement (plugin skips in test mode)
    process.env.NODE_ENV = 'production';
    app = await buildTestApp();
  });

  afterAll(async () => {
    process.env.NODE_ENV = originalNodeEnvironment;
    await app.close();
  });

  test('GET request passes without Origin check', async () => {
    const response = await app.inject({ method: 'GET', url: '/test' });
    expect(response.statusCode).toBe(200);
  });

  test('POST with correct Origin passes', async () => {
    const response = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(response.statusCode).toBe(200);
  });

  test('PATCH with correct Origin passes', async () => {
    const response = await app.inject({
      method: 'PATCH', url: '/test',
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(response.statusCode).toBe(200);
  });

  test('DELETE with correct Origin passes', async () => {
    const response = await app.inject({
      method: 'DELETE', url: '/test',
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(response.statusCode).toBe(200);
  });

  test('POST with wrong Origin returns 403', async () => {
    const response = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: 'http://evil.example.com' },
    });
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body).error.code).toBe('FORBIDDEN_ORIGIN');
  });

  test.each(['POST', 'PATCH', 'DELETE'] as const)('%s that opens a page returns 403', async (method) => {
    const response = await app.inject({
      method, url: '/test',
      headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-mode': 'navigate' },
    });
    expect(response.statusCode).toBe(403);
    expect(JSON.parse(response.body).error.code).toBe('FORBIDDEN_NAVIGATION');
  });

  test('POST that opens a page returns 403 without an Origin too', async () => {
    const response = await app.inject({ method: 'POST', url: '/test', headers: { 'sec-fetch-mode': 'navigate' } });
    expect(response.statusCode).toBe(403);
  });

  test.each(['cors', 'same-origin', 'no-cors'])('POST from a script of the web app passes (%s)', async (mode) => {
    const response = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: ALLOWED_ORIGIN, 'sec-fetch-mode': mode },
    });
    expect(response.statusCode).toBe(200);
  });

  test('GET that opens a page passes', async () => {
    const response = await app.inject({ method: 'GET', url: '/test', headers: { 'sec-fetch-mode': 'navigate' } });
    expect(response.statusCode).toBe(200);
  });

  test('POST with missing Origin passes (non-browser clients are not CSRF-vulnerable)', async () => {
    const response = await app.inject({ method: 'POST', url: '/test' });
    expect(response.statusCode).toBe(200);
  });

  test('DELETE with missing Origin passes (non-browser clients are not CSRF-vulnerable)', async () => {
    const response = await app.inject({ method: 'DELETE', url: '/test' });
    expect(response.statusCode).toBe(200);
  });
});

describe('a refused request and the limit of a route', () => {
  let originalNodeEnvironment: string | undefined;
  beforeEach(() => {
    originalNodeEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
  });
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnvironment;
  });

  test.each([
    ['opens a page', { origin: 'http://other.example.com', 'sec-fetch-mode': 'navigate' }],
    ['comes from another origin', { origin: 'http://other.example.com' }],
  ])('a request that %s is not counted', async (_name, headers) => {
    const app = Fastify();
    process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = ALLOWED_ORIGIN;
    // In the order of the server.
    await app.register(rateLimitPluginWrapped);
    await app.register(originCheckPlugin);
    app.post('/sign-in', { config: { rateLimit: { max: 1, timeWindow: 60_000 } } }, async () => ({ ok: true }));

    const statusOf = async (sent: Record<string, string>) => {
      const { statusCode } = await app.inject({ method: 'POST', url: '/sign-in', headers: sent });
      return statusCode;
    };

    expect(await statusOf(headers)).toBe(403);
    expect(await statusOf(headers)).toBe(403);
    expect(await statusOf({ origin: ALLOWED_ORIGIN })).toBe(200);
    expect(await statusOf({ origin: ALLOWED_ORIGIN })).toBe(429);
    await app.close();
  });
});

describe('a refused request to the agent interface', () => {
  const MINUTE = { rateLimitMax: 10, rateLimitWindow: 60_000 };
  const EACH_FAMILY = { read: MINUTE, search: MINUTE, write: MINUTE, upload: MINUTE, events: MINUTE };
  let originalNodeEnvironment: string | undefined;
  beforeEach(() => {
    originalNodeEnvironment = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
  });
  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnvironment;
  });

  test.each([
    ['opens a page', { 'sec-fetch-mode': 'navigate' }],
    ['comes from another origin', { origin: 'http://other.example.com' }],
  ])('looks like one to a path that does not exist, when it %s', async (_name, headers) => {
    const app = Fastify();
    process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = ALLOWED_ORIGIN;
    decorateApp(app, 'config', { agent: { internalSecret: 's'.repeat(40) } });
    await app.register(originCheckPlugin);
    await app.register(async (scope) => {
      installAgentInternalSecretGuard(scope);
      installAgentRateLimit(scope, {
        api: EACH_FAMILY,
        apiPerClient: EACH_FAMILY,
        failedAuthentication: new FailedAuthenticationLimiter(MINUTE),
        identify: () => null,
        limits: async () => ({ readMaxBytes: 1, batchMaxChanges: 1, batchMaxBytes: 1, uploadMaxBytes: 1 }),
        quota: async () => null,
      });
      scope.post('/edits', async () => ({ ok: true }));
    }, { prefix: '/agent/v1' });

    const [there, missing] = [
      await app.inject({ method: 'POST', url: '/agent/v1/edits', headers }),
      await app.inject({ method: 'POST', url: '/nothing/here', headers }),
    ];
    expect(there.statusCode).toBe(missing.statusCode);
    expect(there.body).toBe(missing.body);
    expect(Object.keys(there.headers)).toEqual(Object.keys(missing.headers));
    await app.close();
  });
});

describe('originCheckPlugin origin resolution', () => {
  const savedEnvironment: Record<string, string | undefined> = {};

  beforeEach(() => {
    for (const key of ['NODE_ENV', 'ASCIIDOCOLLAB_API_FRONTEND_URL', 'FRONTEND_URL']) {
      savedEnvironment[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(savedEnvironment)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  test('falls back to FRONTEND_URL when neither the config nor the namespaced variable is set', async () => {
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://legacy.example.com';
    const app = Fastify();
    await app.register(originCheckPlugin);
    app.post('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
    await app.ready();

    const allowed = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: 'https://legacy.example.com' },
    });
    const rejected = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: 'https://other.example.com' },
    });

    expect(allowed.statusCode).toBe(200);
    expect(rejected.statusCode).toBe(403);
    await app.close();
  });

  test('refuses to start in production when no frontend origin is configured', async () => {
    process.env.NODE_ENV = 'production';
    const app = Fastify();
    decorateApp(app, 'config', { env: 'production' });
    app.register(originCheckPlugin);

    await expect(app.ready()).rejects.toThrow('ASCIIDOCOLLAB_API_FRONTEND_URL must be set in production');
  });

  test('leaves the placeholder frontend origin unenforced outside production', async () => {
    process.env.NODE_ENV = 'development';
    const app = Fastify();
    decorateApp(app, 'config', { env: 'development', api: { frontendUrl: 'https://asciidocollab.example.com' } });
    await app.register(originCheckPlugin);
    app.post('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
    await app.ready();

    const response = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: 'https://anything.example.com' },
    });

    expect(response.statusCode).toBe(200);
    await app.close();
  });

  test('skips enforcement entirely in the test environment', async () => {
    process.env.NODE_ENV = 'test';
    process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = ALLOWED_ORIGIN;
    const app = Fastify();
    await app.register(originCheckPlugin);
    app.post('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
    await app.ready();

    const response = await app.inject({
      method: 'POST', url: '/test',
      headers: { origin: 'http://evil.example.com' },
    });

    expect(response.statusCode).toBe(200);
    await app.close();
  });
});
