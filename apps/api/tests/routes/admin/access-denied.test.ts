import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { createConfig } from '../../../src/config/schema';
import { accessDeniedRoute } from '../../../src/routes/admin/access-denied';
import { decorateApp } from '../../helpers/decorate-app';

jest.mock('../../../src/plugins/require-auth', () => ({
  requireAuth: jest.fn((_request: unknown, _rep: unknown, done: () => void) => done()),
  getAuthenticatedUserId: jest.fn(() => '550e8400-e29b-41d4-a716-446655440001'),
}));

function buildTestServer(rateLimitMax = 1000) {
  const app = Fastify();
  app.addHook('onRequest', async (request) => {
    Object.assign(request, { session: { userId: '550e8400-e29b-41d4-a716-446655440001' } });
  });
  app.register(rateLimit, { global: false });
  const savedLogs: unknown[] = [];

  decorateApp(app, 'repos', {
    auditLog: {
      save: jest.fn().mockImplementation((log: unknown) => { savedLogs.push(log); }),
    },
  });

  decorateApp(app, 'config', { admin: { accessDenied: { rateLimitMax, rateLimitWindow: 60_000 } } });

  app.register(accessDeniedRoute);
  return { app, savedLogs };
}

function buildUnauthenticatedServer() {
  const { requireAuth } = jest.requireMock('../../../src/plugins/require-auth');
  (requireAuth as jest.Mock).mockImplementationOnce((_r: unknown, reply: { status: (n: number) => { send: (b: unknown) => void } }) => {
    reply.status(401).send({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } });
  });
  return buildTestServer();
}

describe('POST /admin/access-denied', () => {
  test('authenticated request saves AuditLog and returns 204', async () => {
    const { app, savedLogs } = buildTestServer();
    const response = await app.inject({
      method: 'POST',
      url: '/admin/access-denied',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ resource: '/dashboard/admin/settings' }),
    });
    expect(response.statusCode).toBe(204);
    expect(savedLogs).toHaveLength(1);
    const log = savedLogs[0] as { action: string; resourceType: string; resourceId: string };
    expect(log.action).toBe('UNAUTHORIZED_PAGE_ACCESS');
    expect(log.resourceType).toBe('PAGE');
    expect(log.resourceId).toBe('/dashboard/admin/settings');
  });

  test('unauthenticated request returns 401', async () => {
    const { app } = buildUnauthenticatedServer();
    const response = await app.inject({
      method: 'POST',
      url: '/admin/access-denied',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ resource: '/dashboard/admin/settings' }),
    });
    expect(response.statusCode).toBe(401);
  });

  test('missing resource field returns 400', async () => {
    const { app } = buildTestServer();
    const response = await app.inject({
      method: 'POST',
      url: '/admin/access-denied',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(response.statusCode).toBe(400);
  });

  test('a page address of 500 characters is recorded, a longer one is refused with 400', async () => {
    const { app, savedLogs } = buildTestServer();
    const report = async (length: number) => {
      const { statusCode } = await app.inject({ method: 'POST', url: '/admin/access-denied', payload: { resource: 'a'.repeat(length) } });
      return statusCode;
    };

    expect(await report(501)).toBe(400);
    expect(savedLogs).toHaveLength(0);
    expect(await report(500)).toBe(204);
    expect(savedLogs).toHaveLength(1);
  });

  test('more reports than allowed in the window are refused with 429 and not recorded', async () => {
    const { app, savedLogs } = buildTestServer(2);
    const report = async () => {
      const { statusCode } = await app.inject({ method: 'POST', url: '/admin/access-denied', payload: { resource: '/dashboard/admin' } });
      return statusCode;
    };

    expect([await report(), await report(), await report()]).toEqual([204, 204, 429]);
    expect(savedLogs).toHaveLength(2);
  });

  test('the limit is 30 reports a minute, and the environment changes it', () => {
    expect(createConfig().get('admin.accessDenied')).toEqual({ rateLimitMax: 30, rateLimitWindow: 60_000 });
    process.env.ASCIIDOCOLLAB_ADMIN_ACCESS_DENIED_RATE_LIMIT_MAX = '5';
    process.env.ASCIIDOCOLLAB_ADMIN_ACCESS_DENIED_RATE_LIMIT_WINDOW = '1000';
    try {
      expect(createConfig().get('admin.accessDenied')).toEqual({ rateLimitMax: 5, rateLimitWindow: 1000 });
    } finally {
      delete process.env.ASCIIDOCOLLAB_ADMIN_ACCESS_DENIED_RATE_LIMIT_MAX;
      delete process.env.ASCIIDOCOLLAB_ADMIN_ACCESS_DENIED_RATE_LIMIT_WINDOW;
    }
  });
});
