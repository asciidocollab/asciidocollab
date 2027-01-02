import { randomUUID } from 'node:crypto';
import { Email, Timestamps, User, UserId } from '@asciidocollab/domain';
import { startTestContainer, stopTestContainer } from '@asciidocollab/testing';
import { buildServer } from '../src/index';
import { usersRemoveRoute } from '../src/routes/admin/users-remove';
import { loginRoute } from '../src/routes/auth/login';
import { setupTestEnvironment } from './helpers/test-environment';

const PASSWORD = 'ValidP@ssw0rd123!';

describe('DELETE /admin/users/:id with a real database', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  let testContext: Awaited<ReturnType<typeof startTestContainer>>;
  let administrator: User;
  let leaver: User;

  beforeAll(async () => {
    setupTestEnvironment();
    testContext = await startTestContainer();
    app = await buildServer({ prisma: testContext.client });
    await app.register(loginRoute);
    await app.register(usersRemoveRoute);
    await app.ready();
  });

  beforeEach(async () => {
    await app.prisma.project.deleteMany();
    await app.prisma.user.deleteMany();
    administrator = await createUser('Ada Winter', true);
    leaver = await createUser('Ben Sommer', false);
  });

  afterAll(async () => {
    await app.close();
    await stopTestContainer(testContext);
  });

  async function createUser(name: string, isAdmin: boolean): Promise<User> {
    const id = UserId.create(randomUUID());
    const passwordHash = await app.services.passwordHasher.hash(PASSWORD);
    const user = new User(
      id, Email.create(`${id.value}@example.com`), name, passwordHash, [], null, null, isAdmin, new Timestamps(), true, 'SELF_REGISTERED',
    );
    await app.repos.user.save(user);
    return user;
  }

  /** Creates a project that the leaver owns alone. */
  async function createProject(name: string): Promise<string> {
    const { id } = await app.prisma.project.create({ data: { name, members: { create: { userId: leaver.id.value, role: 'OWNER' } } } });
    return id;
  }

  async function signIn(user: User): Promise<{ cookie: string }> {
    const response = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: user.email.value, password: PASSWORD } });
    expect(response.statusCode).toBe(200);
    return { cookie: `${response.cookies[0]?.name}=${response.cookies[0]?.value}` };
  }

  const owners = async (projectId: string) => {
    const members = await app.prisma.projectMember.findMany({ where: { projectId, role: 'OWNER' } });
    return members.map(({ userId }) => userId);
  };

  const remove = (target: User, headers: { cookie: string }) =>
    app.inject({ method: 'DELETE', url: `/admin/users/${target.id.value}`, headers });

  it('deletes the account and its sessions, and names every project that the administrator now owns', async () => {
    const handbook = await createProject('Operations Handbook');
    await signIn(leaver);

    const response = await remove(leaver, await signIn(administrator));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ message: 'User removed', projectsTransferred: [{ id: handbook, name: 'Operations Handbook' }] });
    expect(await owners(handbook)).toEqual([administrator.id.value]);
    expect(await app.repos.user.findById(leaver.id)).toBeNull();
    expect(await app.prisma.session.count({ where: { userId: leaver.id.value } })).toBe(0);
  });

  it('leaves everything as it was when the account cannot be deleted', async () => {
    const handbook = await createProject('Operations Handbook');
    await signIn(leaver);
    const headers = await signIn(administrator);
    await app.prisma.$executeRaw`CREATE FUNCTION keep_users() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'the disk is full'; END $$`;
    await app.prisma.$executeRaw`CREATE TRIGGER keep_users BEFORE DELETE ON "User" FOR EACH ROW EXECUTE FUNCTION keep_users()`;
    try {
      const response = await remove(leaver, headers);
      expect(response.statusCode).toBe(500);
    } finally {
      await app.prisma.$executeRaw`DROP FUNCTION keep_users CASCADE`;
    }

    expect(await owners(handbook)).toEqual([leaver.id.value]);
    expect(await app.prisma.session.count({ where: { userId: leaver.id.value } })).toBe(1);
  });

  it('answers 403 to somebody who is no administrator, and 404 for an account that is gone', async () => {
    const gone = await createUser('Cem Herbst', false);
    await app.prisma.user.delete({ where: { id: gone.id.value } });

    const refused = await remove(administrator, await signIn(leaver));
    const missing = await remove(gone, await signIn(administrator));

    expect([refused.statusCode, missing.statusCode]).toEqual([403, 404]);
    expect(await app.repos.user.findById(administrator.id)).not.toBeNull();
  });

  it('leaves no project without an owner when one is created for the person at the same moment', async () => {
    const headers = await signIn(administrator);
    const id = randomUUID();
    const created = Promise.withResolvers<void>();
    const mayCommit = Promise.withResolvers<void>();
    const creating = app.prisma.$transaction(async (transaction) => {
      await transaction.project.create({ data: { id, name: 'Travel Notes', members: { create: { userId: leaver.id.value, role: 'OWNER' } } } });
      created.resolve();
      await mayCommit.promise;
    });
    await created.promise;

    const removing = remove(leaver, headers);
    await waitForBlockedStatement();
    mayCommit.resolve();
    await creating;
    const response = await removing;

    expect(response.json().projectsTransferred).toEqual([{ id, name: 'Travel Notes' }]);
    expect(await owners(id)).toEqual([administrator.id.value]);
  });

  /** Waits until a statement in the database waits for a lock. */
  async function waitForBlockedStatement(): Promise<void> {
    for (;;) {
      const blocked = await app.prisma.$queryRaw<unknown[]>`
        SELECT pid FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`;
      if (blocked.length > 0) return;
      await new Promise((resolve) => setImmediate(resolve));
    }
  }
});
