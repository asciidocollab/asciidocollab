import { randomUUID } from 'node:crypto';
import { buildServer } from '../src/index';
import { registerRoute } from '../src/routes/auth/register';
import { loginRoute } from '../src/routes/auth/login';
import { projectRoutes } from '../src/routes/projects';
import { memberRoutes } from '../src/routes/projects/members';
import { usersSearchRoute } from '../src/routes/projects/users-search';
import { requireAuth } from '../src/plugins/require-auth';
import { startTestContainer, stopTestContainer } from '@asciidocollab/testing';
import { setupTestEnvironment } from './helpers/test-environment';

const TEST_PASSWORD = 'ValidP@ssw0rd123!';

describe('GET /api/users/search', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let testContext: Awaited<ReturnType<typeof startTestContainer>>;
  let passwordHash: string;
  let sessionCookie: string;
  let projectId: string;
  const findableId = randomUUID();

  beforeAll(async () => {
    setupTestEnvironment();
    testContext = await startTestContainer();
    app = await buildServer({ prisma: testContext.client });
    await app.register(registerRoute);
    await app.register(loginRoute);
    await app.register(async (scopedApp) => {
      scopedApp.addHook('preHandler', requireAuth);
      await scopedApp.register(projectRoutes);
      await scopedApp.register(memberRoutes);
      await scopedApp.register(usersSearchRoute);
    });
    await app.ready();

    const firstEmail = `search-first-${Date.now()}@example.com`;
    const registrationResponse = await app.inject({
      method: 'POST', url: '/auth/register',
      payload: { email: firstEmail, password: TEST_PASSWORD, displayName: 'SearchOwner' },
    });
    sessionCookie = registrationResponse.headers['set-cookie'] as string;
    passwordHash = await app.services.passwordHasher.hash(TEST_PASSWORD);

    const projectResponse = await app.inject({
      method: 'POST', url: '/api/projects',
      headers: { cookie: sessionCookie },
      payload: { name: 'Search Test Project' },
    });
    projectId = projectResponse.json().data.id;

    await testContext.client.user.create({
      data: {
        id: findableId, email: 'searchable@example.com',
        displayName: 'Findable User', passwordHash,
        passwordHistory: [], samlSubject: null, mfaSecret: null,
        createdAt: new Date(), updatedAt: new Date(),
      },
    });
  });

  afterAll(async () => {
    await app.close();
    await stopTestContainer(testContext);
  });

  function search(query: Record<string, string>) {
    return app.inject({ method: 'GET', url: '/api/users/search', query, headers: { cookie: sessionCookie } });
  }

  test('returns 401 without session', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/users/search', query: { q: 'find', projectId } });
    expect(response.statusCode).toBe(401);
  });

  test('finds somebody by any part of their name, with a shortened address', async () => {
    const response = await search({ q: 'dable', projectId });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      data: { users: [{ userId: findableId, displayName: 'Findable User', maskedEmail: 's•••@example.com' }] },
    });
  });

  test('finds somebody by their whole address, and by no part of it', async () => {
    const whole = await search({ q: 'Searchable@example.com', projectId });
    expect(whole.json().data.users).toMatchObject([{ userId: findableId }]);
    const part = await search({ q: 'searchable@exam', projectId });
    expect(part.json().data.users).toEqual([]);
    const domain = await search({ q: 'example', projectId });
    expect(domain.json().data.users).toEqual([]);
  });

  test('leaves out the members of the project, however they are searched for', async () => {
    const added = await app.inject({
      method: 'POST', url: `/api/projects/${projectId}/members`,
      headers: { cookie: sessionCookie },
      payload: { userId: findableId, role: 'viewer' },
    });
    expect(added.statusCode).toBe(201);

    const byName = await search({ q: 'Findable', projectId });
    expect(byName.json().data.users).toEqual([]);
    const byAddress = await search({ q: 'searchable@example.com', projectId });
    expect(byAddress.json().data.users).toEqual([]);
  });

  test("refuses to search for a project of somebody else's", async () => {
    const other = await testContext.client.project.create({
      data: { id: randomUUID(), name: 'Of somebody else', createdAt: new Date(), updatedAt: new Date() },
    });
    const response = await search({ q: 'Findable', projectId: other.id });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe('FORBIDDEN');
  });
});
