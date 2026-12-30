import Fastify from 'fastify';
import { hasVerifiedEmail, requireEmailVerified } from '../../src/plugins/require-email-verified';
import { decorateApp } from '../helpers/decorate-app';

const USER_ID = '550e8400-e29b-41d4-a716-446655440001';

/** Asks for a page with the given session while the database holds `storedUser`. */
async function ask(session: object, storedUser: { emailVerified: boolean } | null, required = true) {
  const app = Fastify();
  const findById = jest.fn().mockResolvedValue(storedUser);
  decorateApp(app, 'config', { auth: { emailVerification: { required } } });
  decorateApp(app, 'repos', { user: { findById } });
  app.addHook('preHandler', async (request) => {
    Object.assign(request, { session });
  });
  app.addHook('preHandler', requireEmailVerified);
  app.get('/test', async (_request, reply) => reply.status(200).send({ ok: true }));
  const response = await app.inject({ method: 'GET', url: '/test' });
  await app.close();
  return { response, findById };
}

describe('hasVerifiedEmail', () => {
  it.each([true, false])('says no when nobody is signed in, with verification required: %s', async (required) => {
    const app = Fastify();
    decorateApp(app, 'config', { auth: { emailVerification: { required } } });
    app.addHook('preHandler', async (request) => {
      Object.assign(request, { session: {} });
    });
    app.get('/test', async (request) => ({ verified: await hasVerifiedEmail(request) }));
    const response = await app.inject({ method: 'GET', url: '/test' });
    expect(response.json()).toEqual({ verified: false });
    await app.close();
  });
});

describe('requireEmailVerified', () => {
  it('passes without reading the user when the session says verified', async () => {
    const { response, findById } = await ask({ userId: USER_ID, emailVerified: true }, null);
    expect(response.statusCode).toBe(200);
    expect(findById).not.toHaveBeenCalled();
  });

  it.each([
    ['false', { userId: USER_ID, emailVerified: false }],
    ['undefined', { userId: USER_ID }],
  ])('rejects with 403 when emailVerified is %s and the stored user is not verified', async (_name, session) => {
    const { response } = await ask(session, { emailVerified: false });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('EMAIL_NOT_VERIFIED');
  });

  it('rejects with 403 when the user is gone', async () => {
    const { response } = await ask({ userId: USER_ID, emailVerified: false }, null);
    expect(response.statusCode).toBe(403);
  });

  it('passes and remembers it when the address was verified after signing in', async () => {
    const session = { userId: USER_ID, emailVerified: false };
    const { response } = await ask(session, { emailVerified: true });
    expect(response.statusCode).toBe(200);
    expect(session.emailVerified).toBe(true);
  });

  it('passes without marking the session while no verification is required, so that requiring it later still counts', async () => {
    const session = { userId: USER_ID, emailVerified: false };
    const { response } = await ask(session, { emailVerified: false }, false);
    expect(response.statusCode).toBe(200);
    expect(session.emailVerified).toBe(false);
  });

  it('passes when there is no userId (unauthenticated request)', async () => {
    const { response } = await ask({}, null);
    expect(response.statusCode).toBe(200);
  });
});
