import Fastify from 'fastify';
import type { AuditLog } from '@asciidocollab/domain';
import { fileTreeEventBusPlugin } from '../../src/plugins/file-tree-event-bus';
import { projectRoutes } from '../../src/routes/projects';
import { eventsRoutes } from '../../src/routes/projects/events';
import { fileTreeGetRoutes } from '../../src/routes/projects/file-tree-get';
import { memberRoutes } from '../../src/routes/projects/members';
import { decorateApp } from '../helpers/decorate-app';

jest.mock('../../src/plugins/require-auth', () => ({
  requireAuth: jest.fn((_request: unknown, _reply: unknown, done: () => void) => done()),
  getAuthenticatedUserId: jest.fn(() => '550e8400-e29b-41d4-a716-446655440001'),
}));

const ACTOR_ID = '550e8400-e29b-41d4-a716-446655440001';
const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440002';
const OTHER_USER_ID = '550e8400-e29b-41d4-a716-446655440003';

/**
 * Builds the project routes for somebody with the given role in the project.
 *
 * @param role - The caller's role, or null for somebody who is no member.
 * @returns The server and what it wrote to the audit log.
 */
async function buildTestServer(role: 'viewer' | null) {
  const app = Fastify();
  const saveAudit = jest.fn<Promise<void>, [AuditLog]>().mockResolvedValue(undefined);
  await app.register(fileTreeEventBusPlugin);
  decorateApp(app, 'gitOperationWatcher', { watchActive: jest.fn().mockResolvedValue(undefined) });
  decorateApp(app, 'repos', {
    project: { findById: jest.fn().mockResolvedValue({ id: { value: PROJECT_ID } }) },
    projectMember: {
      findByCompositeKey: jest.fn().mockResolvedValue(role === null ? null : { userId: { value: ACTOR_ID }, role: { value: role } }),
      findByProjectId: jest.fn().mockResolvedValue([{ userId: { value: OTHER_USER_ID }, role: { value: 'owner' } }]),
    },
    fileNode: { findByProjectId: jest.fn().mockResolvedValue([]) },
    document: { findByFileNodeIds: jest.fn().mockResolvedValue([]) },
    auditLog: { save: saveAudit },
  });
  decorateApp(app, 'config', {
    auth: { emailVerification: { required: true } },
    project: { memberAdd: { rateLimitMax: 100, rateLimitWindow: 60_000 } },
  });
  await app.register(projectRoutes);
  await app.register(memberRoutes);
  await app.register(eventsRoutes);
  await app.register(fileTreeGetRoutes);
  await app.ready();
  return { app, saveAudit };
}

const ADD_MEMBER = { method: 'POST', url: `/api/projects/${PROJECT_ID}/members`, payload: { userId: '550e8400-e29b-41d4-a716-446655440009', role: 'viewer' } } as const;

describe('a refused request to a project is recorded', () => {
  it.each([
    { what: 'reading the project', request: { method: 'GET', url: `/api/projects/${PROJECT_ID}` } as const, message: 'Not a member of this project' },
    { what: 'reading its members', request: { method: 'GET', url: `/api/projects/${PROJECT_ID}/members` } as const, message: 'Not a member of this project' },
    { what: 'following its events', request: { method: 'GET', url: `/projects/${PROJECT_ID}/events` } as const, message: 'Not a project member' },
    { what: 'reading its file tree', request: { method: 'GET', url: `/projects/${PROJECT_ID}/files` } as const, message: 'Permission denied' },
    { what: 'adding a member', request: ADD_MEMBER, message: 'Permission denied' },
  ])('$what by somebody who is no member', async ({ request, message }) => {
    const { app, saveAudit } = await buildTestServer(null);

    const response = await app.inject({ ...request, remoteAddress: '192.0.2.7' });

    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: { code: 'FORBIDDEN', message } });
    expect(saveAudit).toHaveBeenCalledTimes(1);
    const [entry] = saveAudit.mock.calls[0];
    expect(entry).toMatchObject({
      action: 'authz.denied',
      userId: { value: ACTOR_ID },
      projectId: { value: PROJECT_ID },
      resourceType: 'Project',
      resourceId: PROJECT_ID,
      metadata: { reason: 'not_a_project_member', origin: { ipAddress: '192.0.2.7' } },
    });
    await app.close();
  });

  it('adding a member by a viewer, with their role as the reason', async () => {
    const { app, saveAudit } = await buildTestServer('viewer');

    const response = await app.inject(ADD_MEMBER);

    expect(response.statusCode).toBe(403);
    expect(saveAudit.mock.calls.map(([entry]) => entry.metadata.reason)).toEqual(['insufficient_role']);
    await app.close();
  });
});
