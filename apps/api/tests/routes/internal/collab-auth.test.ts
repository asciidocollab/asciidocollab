import Fastify from 'fastify';
import { collabAuthRoute } from '../../../src/routes/internal/collab-auth';
import { decorateApp } from '../../helpers/decorate-app';

const USER_ID = '550e8400-e29b-41d4-a716-446655440001';
const PROJECT_ID = '550e8400-e29b-41d4-a716-446655440002';
const FILE_NODE_ID = '550e8400-e29b-41d4-a716-446655440005';
const YJS_STATE_ID = '550e8400-e29b-41d4-a716-446655440003';
const DOC_ID = '550e8400-e29b-41d4-a716-446655440004';

const DOCUMENT_URL = `/internal/collab/auth/document?projectId=${PROJECT_ID}&yjsStateId=${YJS_STATE_ID}`;
const PRESENCE_URL = `/internal/collab/auth/presence?projectId=${PROJECT_ID}`;

/** How long the session of the tests lasts, in milliseconds. */
const MAX_AGE = 300_000;

/** The session of a request of the browser where the user is signed in. */
function signedInSession(emailVerified = true) {
  return { userId: USER_ID, emailVerified, cookie: { maxAge: MAX_AGE }, save: jest.fn(async () => {}) };
}

/** A signed-in session as the store hands it over: it runs out in a minute if nobody uses it. */
const loadedSession = (userId: string) => ({ ...signedInSession(), userId, storedUntil: Date.now() + 60_000 });

/** The settings the routes read. */
const configWith = (required: boolean, rolling = true) => ({
  auth: { emailVerification: { required }, session: { cookie: { rolling } } },
});

const mockDocument = {
  id: { value: DOC_ID },
  fileNodeId: { value: FILE_NODE_ID },
};

function makeProjectId(value: string) {
  return { value, equals: (other: { value: string }) => other.value === value };
}

function buildTestServer(options: {
  authenticated?: boolean;
  memberRole?: string | null;
  fileNodeProjectId?: string;
  activeGitOperation?: { kind: string } | null;
  emailVerified?: boolean;
  verificationRequired?: boolean;
  rolling?: boolean;
  session?: object;
} = {}) {
  const { authenticated = true, memberRole = 'editor', fileNodeProjectId = PROJECT_ID, emailVerified = true, verificationRequired = true, rolling = true } = options;
  const session = options.session ?? (authenticated ? signedInSession(emailVerified) : {});
  const app = Fastify();

  app.addHook('preHandler', async (request) => {
    Object.assign(request, { session });
  });

  const member = memberRole === null ? null : { role: { value: memberRole } };
  const fileNode = { id: { value: FILE_NODE_ID }, projectId: makeProjectId(fileNodeProjectId) };

  decorateApp(app, 'repos', {
    user: { findById: jest.fn().mockResolvedValue({ emailVerified }) },
    document: { findByYjsStateId: jest.fn().mockResolvedValue(mockDocument) },
    fileNode: { findById: jest.fn().mockResolvedValue(fileNode) },
    projectMember: { findByCompositeKey: jest.fn().mockResolvedValue(member) },
    gitOperation: {
      findActiveOperation: jest.fn().mockResolvedValue(
        options.activeGitOperation === undefined ? null : options.activeGitOperation,
      ),
    },
  });

  decorateApp(app, 'config', configWith(verificationRequired, rolling));

  app.register(collabAuthRoute);
  return app;
}

describe.each([['document', DOCUMENT_URL], ['presence', PRESENCE_URL]])('a %s room and the email address', (_room, url) => {
  test('while verification is required, an unverified address → 403', async () => {
    const app = buildTestServer({ emailVerified: false });
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'Forbidden' });
    await app.close();
  });

  test('while verification is not required, an unverified address → 200', async () => {
    const app = buildTestServer({ emailVerified: false, verificationRequired: false });
    const response = await app.inject({ method: 'GET', url });
    expect(response.statusCode).toBe(200);
    await app.close();
  });
});

describe.each([['document', DOCUMENT_URL], ['presence', PRESENCE_URL]])('a %s room and the session', (_room, url) => {
  const openUrl = `${url}&openFor=${USER_ID}`;

  test('a new connection uses the session, so it lasts longer', async () => {
    const session = loadedSession(USER_ID);
    const app = buildTestServer({ session });
    const response = await app.inject({ method: 'GET', url });
    expect(session.save).toHaveBeenCalledTimes(1);
    expect(response.json().sessionMsLeft).toBe(MAX_AGE);
    await app.close();
  });

  test('a new connection leaves a session alone that lasts a fixed time', async () => {
    const session = loadedSession(USER_ID);
    const app = buildTestServer({ session, rolling: false });
    const response = await app.inject({ method: 'GET', url });
    expect(session.save).not.toHaveBeenCalled();
    expect(response.json().sessionMsLeft).toBeLessThanOrEqual(60_000);
    expect(response.json().sessionMsLeft).toBeGreaterThan(0);
    await app.close();
  });

  test('a session without an end of its own has no time left to count on', async () => {
    const app = buildTestServer({ session: { ...signedInSession(), cookie: {} } });
    for (const asked of [url, openUrl]) {
      const response = await app.inject({ method: 'GET', url: asked });
      expect(response.json().sessionMsLeft).toBe(0);
    }
    await app.close();
  });

  test('a question about an open connection does not use the session, and says how long it lasts', async () => {
    const session = loadedSession(USER_ID);
    const app = buildTestServer({ session });
    const response = await app.inject({ method: 'GET', url: openUrl });
    expect(response.statusCode).toBe(200);
    expect(session.save).not.toHaveBeenCalled();
    expect(response.json().sessionMsLeft).toBeLessThanOrEqual(60_000);
    expect(response.json().sessionMsLeft).toBeGreaterThan(0);
    await app.close();
  });

  test.each([
    ['nobody is signed in any more', {}],
    ['somebody else is signed in', loadedSession('550e8400-e29b-41d4-a716-446655440077')],
  ])('an open connection while %s: still about its own person, with no session', async (_who, session) => {
    const app = buildTestServer({ session });
    const response = await app.inject({ method: 'GET', url: openUrl });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ userId: USER_ID, sessionMsLeft: null });
    await app.close();
  });

  test('an open connection of somebody who is no member any more → 403', async () => {
    const app = buildTestServer({ memberRole: null });
    const response = await app.inject({ method: 'GET', url: openUrl });
    expect(response.statusCode).toBe(403);
    await app.close();
  });

  test('an open connection goes on while git is at work', async () => {
    const app = buildTestServer({ activeGitOperation: { kind: 'PULL' } });
    const response = await app.inject({ method: 'GET', url: openUrl });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  test.each(['editor', null])('a page opened by somebody else → 403 with that reason, before anything about the role (%s)', async (memberRole) => {
    const session = loadedSession(USER_ID);
    const app = buildTestServer({ session, memberRole, emailVerified: false });
    const response = await app.inject({ method: 'GET', url: `${url}&openedBy=550e8400-e29b-41d4-a716-446655440077` });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ error: 'other_user' });
    expect(session.save).not.toHaveBeenCalled();
    await app.close();
  });

  test('a page opened by the person who is signed in → as without a name', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `${url}&openedBy=${USER_ID}` });
    expect(response.statusCode).toBe(200);
    await app.close();
  });

  test('a page opened by somebody, in a browser where nobody is signed in → 401', async () => {
    const app = buildTestServer({ authenticated: false });
    const response = await app.inject({ method: 'GET', url: `${url}&openedBy=${USER_ID}` });
    expect(response.statusCode).toBe(401);
    await app.close();
  });

  test('a person who is not given by id → 400', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `${url}&openFor=somebody` });
    expect(response.statusCode).toBe(400);
    await app.close();
  });
});

describe('GET /internal/collab/auth/document', () => {
  test('editor → 200 { role: "editor", userId }', async () => {
    const app = buildTestServer({ memberRole: 'editor' });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ role: 'editor', userId: USER_ID, sessionMsLeft: MAX_AGE });
  });

  test('findByCompositeKey is called with (projectId, userId) — args not swapped', async () => {
    const app = buildTestServer({ memberRole: 'editor' });
    await app.inject({ method: 'GET', url: DOCUMENT_URL });
    const mock = (app as unknown as { repos: { projectMember: { findByCompositeKey: jest.Mock } } })
      .repos.projectMember.findByCompositeKey;
    expect(mock).toHaveBeenCalledWith(
      expect.objectContaining({ value: PROJECT_ID }),
      expect.objectContaining({ value: USER_ID }),
    );
  });

  test('owner → 200 { role: "editor" }', async () => {
    const app = buildTestServer({ memberRole: 'owner' });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ role: 'editor', userId: USER_ID, sessionMsLeft: MAX_AGE });
  });

  test('viewer → 200 { role: "observer" }', async () => {
    const app = buildTestServer({ memberRole: 'viewer' });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ role: 'observer', userId: USER_ID, sessionMsLeft: MAX_AGE });
  });

  test('unauthenticated → 401', async () => {
    const app = buildTestServer({ authenticated: false });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(401);
  });

  test('non-member → 403', async () => {
    const app = buildTestServer({ memberRole: null });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(403);
  });

  // §Audit: authorization denials are logged with actor, resource, reason (never the cookie).
  test('a 403 denial is logged with actor, resource, and reason', async () => {
    const warn = jest.fn();
    const recordingLogger = {
      level: 'info', fatal: jest.fn(), error: jest.fn(), warn, info: jest.fn(), debug: jest.fn(),
      trace: jest.fn(), silent: jest.fn(), child() { return recordingLogger; },
    };
    const app = Fastify({ loggerInstance: recordingLogger });
    app.addHook('preHandler', async (request) => {
      Object.assign(request, { session: signedInSession() });
    });
    decorateApp(app, 'repos', {
      document: { findByYjsStateId: jest.fn().mockResolvedValue(null) },
      fileNode: { findById: jest.fn().mockResolvedValue(null) },
      projectMember: { findByCompositeKey: jest.fn().mockResolvedValue(null) },
      gitOperation: { findActiveOperation: jest.fn().mockResolvedValue(null) },
    });
    decorateApp(app, 'config', configWith(true));
    app.register(collabAuthRoute);

    await app.inject({ method: 'GET', url: DOCUMENT_URL });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ actor: USER_ID, resource: `document:${PROJECT_ID}/${YJS_STATE_ID}`, reason: expect.any(String) }),
      expect.any(String),
    );
    // The browser asks again: the audit log has the denial already.
    await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(recordingLogger.debug).toHaveBeenCalledWith(...warn.mock.calls[0]);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Cookie');
  });

  test('malformed projectId/yjsStateId (not UUIDs) → 400', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `/internal/collab/auth/document?projectId=nope&yjsStateId=nope` });
    expect(response.statusCode).toBe(400);
  });

  test('missing yjsStateId → 400', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `/internal/collab/auth/document?projectId=${PROJECT_ID}` });
    expect(response.statusCode).toBe(400);
  });

  test('unknown yjsStateId (document not found) → 403', async () => {
    const app = Fastify();
    app.addHook('preHandler', async (request) => {
      Object.assign(request, { session: signedInSession() });
    });
    decorateApp(app, 'repos', {
      document: { findByYjsStateId: jest.fn().mockResolvedValue(null) },
      fileNode: { findById: jest.fn().mockResolvedValue(null) },
      projectMember: { findByCompositeKey: jest.fn().mockResolvedValue(null) },
      gitOperation: { findActiveOperation: jest.fn().mockResolvedValue(null) },
    });
    decorateApp(app, 'config', configWith(true));
    app.register(collabAuthRoute);
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(403);
  });

  test('cross-project bypass attempt → 403 (document belongs to a different project)', async () => {
    const OTHER_PROJECT_ID = '550e8400-e29b-41d4-a716-446655440099';
    const app = buildTestServer({ fileNodeProjectId: OTHER_PROJECT_ID, memberRole: 'editor' });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(403);
  });

  test('returns 409 git_operation_in_progress while a content-changing operation (PULL) is active', async () => {
    const app = buildTestServer({ activeGitOperation: { kind: 'PULL' } });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(409);
    expect(JSON.parse(response.body).error.code).toBe('git_operation_in_progress');
  });

  test('does not block the connection when the active operation is not content-changing (e.g. PUSH)', async () => {
    const app = buildTestServer({ activeGitOperation: { kind: 'PUSH' } });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(200);
  });

  test('a non-member is still denied 403 (checked first) even while a content-changing operation is active', async () => {
    const app = buildTestServer({ memberRole: null, activeGitOperation: { kind: 'IMPORT' } });
    const response = await app.inject({ method: 'GET', url: DOCUMENT_URL });
    expect(response.statusCode).toBe(403);
  });
});

describe('GET /internal/collab/auth/presence', () => {
  test('project member → 200 { userId } (no role)', async () => {
    const app = buildTestServer({ memberRole: 'viewer' });
    const response = await app.inject({ method: 'GET', url: PRESENCE_URL });
    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ userId: USER_ID, sessionMsLeft: MAX_AGE });
  });

  test('does not perform a document lookup', async () => {
    const app = buildTestServer({ memberRole: 'editor' });
    await app.inject({ method: 'GET', url: PRESENCE_URL });
    const documentMock = (app as unknown as { repos: { document: { findByYjsStateId: jest.Mock } } })
      .repos.document.findByYjsStateId;
    expect(documentMock).not.toHaveBeenCalled();
  });

  test('non-member → 403', async () => {
    const app = buildTestServer({ memberRole: null });
    const response = await app.inject({ method: 'GET', url: PRESENCE_URL });
    expect(response.statusCode).toBe(403);
  });

  test('unauthenticated → 401', async () => {
    const app = buildTestServer({ authenticated: false });
    const response = await app.inject({ method: 'GET', url: PRESENCE_URL });
    expect(response.statusCode).toBe(401);
  });

  test('malformed projectId (not a UUID) → 400', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `/internal/collab/auth/presence?projectId=nope` });
    expect(response.statusCode).toBe(400);
  });

  test('missing projectId → 400', async () => {
    const app = buildTestServer();
    const response = await app.inject({ method: 'GET', url: `/internal/collab/auth/presence` });
    expect(response.statusCode).toBe(400);
  });

  // §Audit: presence denials are logged with actor, resource (presence:<projectId>), reason.
  test('a 403 denial is logged with actor, resource, and reason', async () => {
    const warn = jest.fn();
    const recordingLogger = {
      level: 'info', fatal: jest.fn(), error: jest.fn(), warn, info: jest.fn(), debug: jest.fn(),
      trace: jest.fn(), silent: jest.fn(), child() { return recordingLogger; },
    };
    const app = Fastify({ loggerInstance: recordingLogger });
    app.addHook('preHandler', async (request) => {
      Object.assign(request, { session: signedInSession() });
    });
    decorateApp(app, 'repos', {
      document: { findByYjsStateId: jest.fn() },
      fileNode: { findById: jest.fn() },
      projectMember: { findByCompositeKey: jest.fn().mockResolvedValue(null) },
      gitOperation: { findActiveOperation: jest.fn().mockResolvedValue(null) },
    });
    decorateApp(app, 'config', configWith(true));
    app.register(collabAuthRoute);

    await app.inject({ method: 'GET', url: PRESENCE_URL });

    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ actor: USER_ID, resource: `presence:${PROJECT_ID}`, reason: expect.any(String) }),
      expect.any(String),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain('Cookie');
  });
});
