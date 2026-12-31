import Fastify from 'fastify';
import rateLimit from '@fastify/rate-limit';
import { limitPerPerson } from '../../src/lib/limit-per-person';

/**
 * Builds a server with one route that takes one request per person. The `x-person` header signs a request in.
 *
 * @returns The server.
 */
async function buildTestServer() {
  const app = Fastify();
  app.addHook('onRequest', async (request) => {
    const person = request.headers['x-person'];
    Object.assign(request, { session: typeof person === 'string' ? { userId: person } : {} });
  });
  await app.register(rateLimit, { global: false });
  app.get('/limited', { config: { rateLimit: limitPerPerson({ rateLimitMax: 1, rateLimitWindow: 60_000 }) } }, async () => 'ok');
  return app;
}

describe('a limit per person', () => {
  it('counts one person wherever they ask from, and nobody else at the same address', async () => {
    const app = await buildTestServer();
    const ask = async (person: string, remoteAddress: string) => {
      const { statusCode } = await app.inject({ method: 'GET', url: '/limited', headers: { 'x-person': person }, remoteAddress });
      return statusCode;
    };

    expect(await ask('ana', '192.0.2.1')).toBe(200);
    expect(await ask('ana', '192.0.2.2')).toBe(429);
    expect(await ask('peter', '192.0.2.1')).toBe(200);
    await app.close();
  });

  it('counts by address when nobody is signed in', async () => {
    const app = await buildTestServer();
    const ask = async (remoteAddress: string) => {
      const { statusCode } = await app.inject({ method: 'GET', url: '/limited', remoteAddress });
      return statusCode;
    };

    expect(await ask('192.0.2.1')).toBe(200);
    expect(await ask('192.0.2.1')).toBe(429);
    expect(await ask('192.0.2.2')).toBe(200);
    await app.close();
  });
});
