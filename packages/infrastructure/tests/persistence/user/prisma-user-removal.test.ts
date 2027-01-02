import { randomUUID } from 'node:crypto';
import { Prisma } from '@prisma/client';
import type { PrismaClient, Role } from '@prisma/client';
import {
  AuditLog, AuditLogId, CreateProjectUseCase, PermissionDeniedError, ProjectName, UserId, UserNotFoundError,
} from '@asciidocollab/domain';
import type { TakenOverProject } from '@asciidocollab/domain';
import { PrismaProjectRepository } from '../../../src/persistence/project/prisma-project.repository';
import { PrismaUserRemoval } from '../../../src/persistence/user/prisma-user-removal';
import { waitForBlockedStatements } from '../../helpers/blocked-statements';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';

const AT = new Date('2026-12-30T12:00:00.000Z');
const TOMORROW = new Date('2026-12-31T12:00:00.000Z');

const namesOf = (projects: readonly TakenOverProject[]) => projects.map(({ name }) => name);

describe('PrismaUserRemoval', () => {
  let container: TestContainer;
  let prisma: PrismaClient;
  let removal: PrismaUserRemoval;
  let admin: UserId;
  let leaver: UserId;

  beforeAll(async () => {
    container = await startTestContainer();
    prisma = container.client;
    removal = new PrismaUserRemoval(prisma);
  });

  beforeEach(async () => {
    await prisma.auditLog.deleteMany();
    await prisma.project.deleteMany();
    await prisma.user.deleteMany();
    admin = await user({ isAdmin: true });
    leaver = await user();
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  async function user({ id = randomUUID(), isAdmin = false }: { id?: string; isAdmin?: boolean } = {}): Promise<UserId> {
    await prisma.user.create({ data: { id, email: `${id}@example.com`, displayName: 'Somebody', isAdmin } });
    return UserId.create(id);
  }

  const withMembers = (id: string, name: string, members: readonly (readonly [UserId, Role])[]): Prisma.ProjectCreateInput => ({
    id,
    name,
    members: { create: members.map(([{ value: userId }, role]) => ({ userId, role })) },
  });

  async function project(name: string, ...members: (readonly [UserId, Role])[]): Promise<string> {
    const id = randomUUID();
    await prisma.project.create({ data: withMembers(id, name, members) });
    return id;
  }

  /** Creates a project the way the app does. */
  const create = (name: string) => new CreateProjectUseCase(new PrismaProjectRepository(prisma)).execute(leaver, ProjectName.create(name), null, []);

  async function grant(userId: UserId, projectId: string, state: 'ACTIVE' | 'PAUSED' | 'REVOKED' = 'ACTIVE'): Promise<string> {
    const { id } = await prisma.agentGrant.create({
      data: {
        user: { connect: { id: userId.value } },
        agentClient: { create: { clientId: randomUUID(), name: 'Writer', state: 'APPROVED', createdVia: 'ADMIN' } },
        scopes: ['FILES_READ'],
        createdAt: AT,
        expiresAt: TOMORROW,
        lastUsedAt: AT,
        state,
        ...(state === 'PAUSED' ? { pauseReason: 'USER', pausedAt: AT } : {}),
        ...(state === 'REVOKED' ? { revokedReason: 'IDLE' } : {}),
        quotas: { editsPerDay: 1, openSuggestionsPerProject: 1, suggestionsPerProposal: 1 },
        projects: { create: { projectId } },
      },
    });
    return id;
  }

  const describeRemoval = (actorId: UserId) => (takenOver: readonly TakenOverProject[]) =>
    new AuditLog(AuditLogId.create(randomUUID()), actorId, null, 'user.removed', 'User', leaver.value, AT, { names: takenOver.map(({ name }) => name) });

  const remove = (actor = admin, target = leaver) => removal.remove(actor, target, AT, describeRemoval(actor));

  /** Removes the person, who has to be there, and answers with what went with them. */
  async function removed(actor?: UserId, target?: UserId) {
    const result = await remove(actor, target);
    if (!result.success) throw result.error;
    return result.value;
  }

  const exists = async ({ value: id }: UserId) => (await prisma.user.count({ where: { id } })) === 1;
  const membersOf = async (projectId: string) => {
    const members = await prisma.projectMember.findMany({ where: { projectId } });
    return new Map(members.map(({ userId, role }) => [userId, role]));
  };

  /** Runs changes in a transaction that stays open until it is told to commit. */
  async function holding(change: (transaction: Prisma.TransactionClient) => Promise<unknown>) {
    const changed = Promise.withResolvers<void>();
    const mayCommit = Promise.withResolvers<void>();
    const done = prisma.$transaction(async (transaction) => {
      await change(transaction);
      changed.resolve();
      await mayCommit.promise;
    });
    await Promise.race([changed.promise, done]);
    return {
      async commit() {
        mayCommit.resolve();
        await done;
      },
    };
  }

  it('makes the administrator the owner of exactly the projects without another one', async () => {
    const other = await user();
    const alone = await project('Travel Notes', [leaver, 'OWNER']);
    const promoted = await project('Atlas', [leaver, 'OWNER'], [admin, 'VIEWER'], [other, 'EDITOR']);
    const shared = await project('Cookbook', [leaver, 'OWNER'], [other, 'OWNER']);
    const reading = await project('Diary', [leaver, 'EDITOR'], [other, 'OWNER']);
    const foreign = await project('Engines', [other, 'OWNER']);

    const { takenOver, memberOf } = await removed();

    expect(takenOver.map(({ id, name }) => [id.value, name])).toEqual([[promoted, 'Atlas'], [alone, 'Travel Notes']]);
    expect(new Set(memberOf.map(({ value }) => value))).toEqual(new Set([alone, promoted, shared, reading]));
    expect(await membersOf(alone)).toEqual(new Map([[admin.value, 'OWNER']]));
    expect(await membersOf(promoted)).toEqual(new Map([[admin.value, 'OWNER'], [other.value, 'EDITOR']]));
    for (const id of [shared, reading, foreign]) expect(await membersOf(id)).toEqual(new Map([[other.value, 'OWNER']]));
    const { joinedAt } = await prisma.projectMember.findFirstOrThrow({ where: { projectId: alone } });
    expect(joinedAt).toEqual(AT);
  });

  it('deletes the account with its sessions and grants, and answers with the grants that were live', async () => {
    const handbook = await project('Handbook', [leaver, 'OWNER']);
    await prisma.session.create({ data: { id: 'signed-in', userId: leaver.value, sid: 'signed-in', data: '{}', expiresAt: TOMORROW } });
    const [active, paused] = [await grant(leaver, handbook), await grant(leaver, handbook, 'PAUSED')];
    await grant(leaver, handbook, 'REVOKED');
    const openSession: Prisma.AgentEditSessionUncheckedCreateInput = {
      grantId: active, projectId: handbook, fileNodeIds: [randomUUID()], lastSeen: {}, activity: 'EDITING', createdAt: AT, expiresAt: TOMORROW,
    };
    const open = await prisma.agentEditSession.create({ data: openSession });
    await prisma.agentEditSession.create({ data: { ...openSession, closedAt: AT } });

    const { grants, editSessions } = await removed();

    expect(new Set(grants.map(({ id }) => id.value))).toEqual(new Set([active, paused]));
    for (const ended of grants) expect(ended).toMatchObject({ state: 'REVOKED', revokedReason: 'ACCOUNT_DELETED' });
    expect(editSessions.map(({ id }) => id.value)).toEqual([open.id]);
    expect(await exists(leaver)).toBe(false);
    expect(await prisma.agentGrant.count()).toBe(0);
    expect(await prisma.session.count()).toBe(0);
  });

  it('writes the audit entry with the projects that were taken over', async () => {
    await project('Handbook', [leaver, 'OWNER']);
    await removed();
    expect(await prisma.auditLog.findMany()).toMatchObject([
      { userId: admin.value, action: 'user.removed', resourceId: leaver.value, metadata: { names: ['Handbook'] } },
    ]);
  });

  it('changes nothing when the last step fails', async () => {
    const handbook = await project('Handbook', [leaver, 'OWNER']);
    const granted = await grant(leaver, handbook);
    const failing = removal.remove(admin, leaver, AT, () => {
      throw new Error('no audit entry');
    });
    await expect(failing).rejects.toThrow('no audit entry');

    expect(await exists(leaver)).toBe(true);
    expect(await membersOf(handbook)).toEqual(new Map([[leaver.value, 'OWNER']]));
    expect(await prisma.agentGrant.findUnique({ where: { id: granted } })).toMatchObject({ state: 'ACTIVE' });
  });

  it('refuses an actor who is no administrator, or is gone, and says when the account is gone', async () => {
    const outsider = await user();
    for (const actor of [outsider, UserId.create(randomUUID())]) {
      expect(await remove(actor)).toEqual({ success: false, error: expect.any(PermissionDeniedError) });
    }
    expect(await exists(leaver)).toBe(true);
    expect(await remove(admin, UserId.create(randomUUID()))).toEqual({ success: false, error: expect.any(UserNotFoundError) });
    expect(await prisma.auditLog.count()).toBe(0);
  });

  describe('while something else changes', () => {
    it('takes over a project that the person is creating', async () => {
      // Holds the creation where it has the project and needs its root folder.
      const holdingFolders = await holding((transaction) => transaction.$executeRaw`LOCK TABLE "FileNode" IN SHARE MODE`);
      const creating = create('Handbook');
      await waitForBlockedStatements(prisma, 1);
      const removing = removed();
      await waitForBlockedStatements(prisma, 2);
      await holdingFolders.commit();

      const created = await creating;
      if (!created.success) throw created.error;
      const { takenOver } = await removing;
      expect(takenOver).toEqual([{ id: created.value.projectId, name: 'Handbook' }]);
      expect(await membersOf(created.value.projectId.value)).toEqual(new Map([[admin.value, 'OWNER']]));
    });

    it('takes over a project whose other owner is leaving', async () => {
      const other = await user();
      const id = await project('Handbook', [leaver, 'OWNER'], [other, 'OWNER']);
      const key = { projectId_userId: { projectId: id, userId: other.value } };
      const leaving = await holding((transaction) => transaction.projectMember.delete({ where: key }));
      const removing = removed();
      await waitForBlockedStatements(prisma, 1);
      await leaving.commit();

      const { takenOver } = await removing;
      expect(namesOf(takenOver)).toEqual(['Handbook']);
      expect(await membersOf(id)).toEqual(new Map([[admin.value, 'OWNER']]));
    });

    it('takes over a project whose other owner is becoming an editor', async () => {
      const other = await user();
      const id = await project('Handbook', [leaver, 'OWNER'], [other, 'OWNER']);
      const key = { projectId_userId: { projectId: id, userId: other.value } };
      const changing = await holding((transaction) => transaction.projectMember.update({ where: key, data: { role: 'EDITOR' } }));
      const removing = removed();
      await waitForBlockedStatements(prisma, 1);
      await changing.commit();

      const { takenOver } = await removing;
      expect(namesOf(takenOver)).toEqual(['Handbook']);
      expect(await membersOf(id)).toEqual(new Map([[admin.value, 'OWNER'], [other.value, 'EDITOR']]));
    });

    it('takes over a project in which the person is becoming the only owner', async () => {
      const other = await user();
      const id = await project('Handbook', [leaver, 'EDITOR'], [other, 'OWNER']);
      const key = (userId: UserId) => ({ projectId_userId: { projectId: id, userId: userId.value } });
      const handingOver = await holding(async (transaction) => {
        await transaction.projectMember.update({ where: key(leaver), data: { role: 'OWNER' } });
        await transaction.projectMember.delete({ where: key(other) });
      });
      const removing = removed();
      await waitForBlockedStatements(prisma, 1);
      await handingOver.commit();

      const { takenOver } = await removing;
      expect(namesOf(takenOver)).toEqual(['Handbook']);
      expect(await membersOf(id)).toEqual(new Map([[admin.value, 'OWNER']]));
    });

    it('does not take over a project that is being deleted', async () => {
      const id = await project('Handbook', [leaver, 'OWNER']);
      const deleting = await holding((transaction) => transaction.project.delete({ where: { id } }));
      const removing = removed();
      await waitForBlockedStatements(prisma, 1);
      await deleting.commit();

      const { takenOver } = await removing;
      expect(takenOver).toEqual([]);
      expect(await exists(leaver)).toBe(false);
    });

    it('lets a project that the person creates and a new grant wait, and stores neither', async () => {
      const handbook = await project('Handbook', [leaver, 'OWNER']);
      // Holds the removal where it has both accounts and needs the project.
      const holdingProject = await holding((transaction) => transaction.$executeRaw`SELECT 1 FROM "Project" FOR UPDATE`);
      const removing = removed();
      await waitForBlockedStatements(prisma, 1);
      const creating = create('Late');
      const granting = Promise.allSettled([grant(leaver, handbook)]);
      await waitForBlockedStatements(prisma, 2);
      await holdingProject.commit();

      const { takenOver } = await removing;
      expect(namesOf(takenOver)).toEqual(['Handbook']);
      expect(await creating).toEqual({ success: false, error: expect.any(UserNotFoundError) });
      expect(await granting).toEqual([expect.objectContaining({ status: 'rejected' })]);
      expect(await prisma.project.findMany({ select: { name: true } })).toEqual([{ name: 'Handbook' }]);
      expect(await prisma.agentGrant.count()).toBe(0);
    });

    it.each(['the lower id', 'the higher id'])('lets one of two administrators who remove each other win, the actor with %s first', async (first) => {
      const second = await user({ isAdmin: true });
      const [lower, higher] = [admin, second].toSorted((a, b) => (a.value < b.value ? -1 : 1));
      if (lower === undefined || higher === undefined) throw new Error('two administrators');
      const [one, two] = first === 'the lower id' ? [lower, higher] : [higher, lower];
      const results = await Promise.all([remove(one, two), remove(two, one)]);

      expect(results.filter(({ success }) => success)).toHaveLength(1);
      expect(await prisma.user.count({ where: { isAdmin: true } })).toBe(1);
    });

    it('starts over from nothing when the database ends it for the sake of another transaction', async () => {
      const id = await project('Handbook', [leaver, 'OWNER']);
      let calls = 0;
      const result = await removal.remove(admin, leaver, AT, (takenOver) => {
        calls += 1;
        if (calls === 1) throw new Prisma.PrismaClientKnownRequestError('deadlock', { code: 'P2034', clientVersion: 'test' });
        return describeRemoval(admin)(takenOver);
      });

      expect(calls).toBe(2);
      expect(result).toMatchObject({ success: true, value: { takenOver: [{ name: 'Handbook' }] } });
      expect(await membersOf(id)).toEqual(new Map([[admin.value, 'OWNER']]));
    });
  });
});
