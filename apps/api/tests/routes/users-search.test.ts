import rateLimit from '@fastify/rate-limit';
import Fastify from 'fastify';
import { Email } from '@asciidocollab/domain';
import { usersSearchRoute } from '../../src/routes/projects/users-search';
import { decorateApp } from '../helpers/decorate-app';

jest.mock('../../src/plugins/require-auth', () => ({
  requireAuth: jest.fn((_request: unknown, _reply: unknown, done: () => void) => done()),
  getAuthenticatedUserId: jest.fn(() => '550e8400-e29b-41d4-a716-446655440001'),
}));

const ACTOR_ID = '550e8400-e29b-41d4-a716-446655440001';
const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440002';
const FOUND_ID = '550e8400-e29b-41d4-a716-446655440003';

/**
 * Builds the user search for somebody with the given role in the project.
 *
 * @param role - The caller's role, or null for somebody who is no member.
 * @param options - How many searches are allowed, and whether addresses have to be verified.
 * @returns The server, its name lookup and its audit log.
 */
async function buildTestServer(role: string | null, { rateLimitMax = 100, required = true } = {}) {
  const app = Fastify();
  app.addHook('onRequest', async (request) => {
    Object.assign(request, { session: { userId: ACTOR_ID } });
  });
  await app.register(rateLimit, { global: false });
  const searchByName = jest.fn().mockResolvedValue([
    { id: { value: FOUND_ID }, displayName: 'Alice', email: Email.create('alice@example.com') },
  ]);
  const saveAudit = jest.fn().mockResolvedValue(undefined);
  decorateApp(app, 'config', {
    auth: { userSearch: { rateLimitMax, rateLimitWindow: 60_000 }, emailVerification: { required } },
  });
  decorateApp(app, 'repos', {
    projectMember: { findByCompositeKey: jest.fn().mockResolvedValue(role === null ? null : { role: { value: role } }) },
    user: { searchByName, findByEmail: jest.fn().mockResolvedValue(null) },
    auditLog: { save: saveAudit },
  });
  await app.register(usersSearchRoute);
  await app.ready();
  const search = (query: Record<string, string>, remoteAddress = '192.0.2.7') =>
    app.inject({ method: 'GET', url: '/api/users/search', query, remoteAddress });
  return { app, search, searchByName, saveAudit };
}

describe('GET /api/users/search', () => {
  it.each([true, false])('shows an owner whom they can add, addresses to be verified: %s', async (required) => {
    const { app, search, searchByName } = await buildTestServer('owner', { required });

    const response = await search({ q: '  ali ', projectId: PROJECT_ID });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: { users: [{ userId: FOUND_ID, displayName: 'Alice', maskedEmail: 'a•••@example.com' }] } });
    expect(searchByName).toHaveBeenCalledWith('ali', { notInProject: expect.objectContaining({ value: PROJECT_ID }), verifiedOnly: required });
    await app.close();
  });

  it.each<{ what: string; query: Record<string, string> }>([
    { what: 'no text', query: { projectId: PROJECT_ID } },
    { what: 'one character', query: { q: 'a', projectId: PROJECT_ID } },
    { what: 'one character among blanks', query: { q: '  a  ', projectId: PROJECT_ID } },
    { what: 'a text longer than any address', query: { q: 'a'.repeat(255), projectId: PROJECT_ID } },
    { what: 'no project', query: { q: 'alice' } },
    { what: 'a project id that is none', query: { q: 'alice', projectId: 'mine' } },
  ])('returns 400 for $what', async ({ query }) => {
    const { app, search, searchByName } = await buildTestServer('owner');
    const response = await search(query);
    expect(response.statusCode).toBe(400);
    expect(searchByName).not.toHaveBeenCalled();
    await app.close();
  });

  it.each(['viewer', 'editor', null])('returns 403 to somebody whose role is %s, and records it', async (role) => {
    const { app, search, searchByName, saveAudit } = await buildTestServer(role);

    const response = await search({ q: 'alice', projectId: PROJECT_ID });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: { code: 'FORBIDDEN', message: 'Permission denied' } });
    expect(searchByName).not.toHaveBeenCalled();
    expect(saveAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'authz.denied' }));
    await app.close();
  });

  it('returns 429 to somebody who searches too often, wherever they connect from', async () => {
    const { app, search } = await buildTestServer('owner', { rateLimitMax: 1 });

    const { statusCode: first } = await search({ q: 'alice', projectId: PROJECT_ID });
    const { statusCode: second } = await search({ q: 'alice', projectId: PROJECT_ID }, '192.0.2.8');

    expect([first, second]).toEqual([200, 429]);
    await app.close();
  });
});
