import Fastify, { type FastifyInstance } from 'fastify';
import { ignoredIssuesRoutes } from '../../../src/routes/grammar/ignored-issues';
import { decorateApp } from '../../helpers/decorate-app';

jest.mock('../../../src/plugins/require-auth', () => ({
  requireAuth: jest.fn((_request: unknown, _rep: unknown, done: () => void) => done()),
  getAuthenticatedUserId: jest.fn(() => '550e8400-e29b-41d4-a716-446655440001'),
}));

const DOCUMENT_ID = '550e8400-e29b-41d4-a716-446655440002';
const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440009';

const USER_ID = '550e8400-e29b-41d4-a716-446655440001';
const ISSUE = { rule: 'SpellCheck', text: 'grammer', before: 'this is', after: 'at work' };

/** A server whose caller has the given role, or none. */
async function buildServer({ role = 'editor', documentExists = true }: { role?: string | null; documentExists?: boolean } = {}) {
  const add = jest.fn();
  const listByUserAndProject = jest.fn(async () => [{ documentId: { value: DOCUMENT_ID }, content: ISSUE }]);
  const app: FastifyInstance = Fastify();
  decorateApp(app, 'repos', {
    ignoredIssue: { add, listByUserAndProject },
    fileNode: {
      findById: jest.fn(async () => (documentExists ? { projectId: { value: PROJECT_ID } } : null)),
    },
    projectMember: {
      findByCompositeKey: jest.fn(async () => (role === null ? null : { role: { value: role } })),
    },
  });
  await app.register(ignoredIssuesRoutes);
  return { app, add, listByUserAndProject };
}

describe('GET /projects/:projectId/ignored-issues', () => {
  const url = `/api/projects/${PROJECT_ID}/ignored-issues`;

  it('returns what the caller ignored, with the file of each', async () => {
    const { app, listByUserAndProject } = await buildServer();
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ data: { issues: [{ documentId: DOCUMENT_ID, ...ISSUE }] } });
    expect(listByUserAndProject).toHaveBeenCalledWith(
      expect.objectContaining({ value: USER_ID }),
      expect.objectContaining({ value: PROJECT_ID }),
    );
  });

  it('denies a caller who is not a member, as for a project that does not exist', async () => {
    const { app, listByUserAndProject } = await buildServer({ role: null });
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(403);
    expect(listByUserAndProject).not.toHaveBeenCalled();
  });
});

describe('POST /documents/:documentId/ignored-issues', () => {
  const url = `/api/documents/${DOCUMENT_ID}/ignored-issues`;

  it.each(['viewer', 'editor'])('saves the issue for a caller who is a %s', async (role) => {
    const { app, add } = await buildServer({ role });
    const response = await app.inject({ method: 'POST', url, payload: ISSUE });
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ data: { documentId: DOCUMENT_ID, ...ISSUE } });
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0][0]).toMatchObject({ userId: { value: USER_ID }, content: ISSUE });
  });

  it('refuses an invalid body without repeating what was sent', async () => {
    const { app, add } = await buildServer();
    const secret = 'confidential'.repeat(200);
    const response = await app.inject({ method: 'POST', url, payload: { ...ISSUE, text: secret } });
    expect(response.statusCode).toBe(400);
    expect(response.body).toContain('text');
    expect(response.body).not.toContain('confidential');
    expect(add).not.toHaveBeenCalled();
  });

  it('refuses to save for somebody else', async () => {
    const { app, add } = await buildServer();
    const response = await app.inject({ method: 'POST', url, payload: { ...ISSUE, userId: PROJECT_ID } });
    expect(response.statusCode).toBe(400);
    expect(add).not.toHaveBeenCalled();
  });

  it.each([
    ['is not a member', { role: null }],
    ['names an unknown document', { documentExists: false }],
  ])('denies a caller who %s', async (_what, options) => {
    const { app, add } = await buildServer(options);
    const response = await app.inject({ method: 'POST', url, payload: ISSUE });
    expect(response.statusCode).toBe(403);
    expect(add).not.toHaveBeenCalled();
  });
});
