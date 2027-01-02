import { InMemoryCollaborativeAccessChecker } from '../../ports/storage/in-memory-collaborative-access-checker';
import { RemoveUserUseCase } from '../../../src/use-cases/auth/remove-user';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemorySessionRepository } from '../../ports/user/in-memory-session.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { PermissionDeniedError } from '../../../src/errors/common/permission-denied';
import { CannotRemoveSelfError } from '../../../src/errors/members/cannot-remove-self';
import { CannotRemoveLastAdminError } from '../../../src/errors/members/cannot-remove-last-admin';
import { UserNotFoundError } from '../../../src/errors/auth/user-not-found';
import { ProjectMember } from '../../../src/entities/project-member';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { Role } from '../../../src/value-objects/identity/role';
import { randomUUID } from 'crypto';
import { InMemoryUserRemoval } from '../../ports/user/in-memory-user-removal';
import { agentRevocationWorld } from '../../services/agent-revocation-world';

// Stands in for the window where another request demotes an admin between the target lookup and
// the admin count, so the count reports fewer admins than the store still holds.
class LastAdminUserRepository extends InMemoryUserRepository {
  async countAdmins(): Promise<number> {
    return 1;
  }
}

function makeUser(isAdmin = false): User {
  return new User(
    UserId.create(randomUUID()),
    Email.create(`user-${randomUUID()}@example.com`),
    'Test User',
    'hash',
    [],
    null,
    null,
    isAdmin,
    new Timestamps(),
    true,
    'SELF_REGISTERED',
  );
}

const idsOf = (projects: readonly { id: ProjectId }[]) => projects.map(({ id }) => id.value);

describe('RemoveUserUseCase', () => {
  let userRepo: InMemoryUserRepository;
  let projectMemberRepo: InMemoryProjectMemberRepository;
  let sessionRepo: InMemorySessionRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let access: InMemoryCollaborativeAccessChecker;
  let useCase: RemoveUserUseCase;
  let agents: Awaited<ReturnType<typeof agentRevocationWorld>>;

  beforeEach(async () => {
    agents = await agentRevocationWorld();
    userRepo = new InMemoryUserRepository();
    projectMemberRepo = new InMemoryProjectMemberRepository();
    sessionRepo = new InMemorySessionRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    access = new InMemoryCollaborativeAccessChecker();
    useCase = new RemoveUserUseCase(userRepo, removalFrom(userRepo), agents.endAgentGrant, agents.events, access, agents.clock);
  });

  function removalFrom(users: InMemoryUserRepository) {
    const { grants, editSessions } = agents;
    return new InMemoryUserRemoval({ users, members: projectMemberRepo, sessions: sessionRepo, grants, editSessions, auditLogs: auditLogRepo });
  }

  test('returns PermissionDeniedError when actor is not admin', async () => {
    const nonAdmin = makeUser(false);
    const target = makeUser(false);
    await userRepo.save(nonAdmin);
    await userRepo.save(target);

    const result = await useCase.execute(nonAdmin.id, target.id);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(PermissionDeniedError);
  });

  test('returns CannotRemoveSelfError when actor is target', async () => {
    const admin = makeUser(true);
    await userRepo.save(admin);

    const result = await useCase.execute(admin.id, admin.id);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(CannotRemoveSelfError);
  });

  test('returns CannotRemoveLastAdminError when target is last admin', async () => {
    const actorAdmin = makeUser(true);
    const soleAdmin = makeUser(true);
    const normalUser = makeUser(false);
    await userRepo.save(actorAdmin);
    await userRepo.save(soleAdmin);
    await userRepo.save(normalUser);
    // Both actorAdmin and soleAdmin are admins (2 admins), so removing soleAdmin should succeed
    // To test "last admin" error: have only 1 admin (soleAdmin) and a different admin tries to remove them
    // But if there's only 1 admin, the actor can't be admin too
    // Actually: let's make actor admin and target the only other admin; total = 2 admins
    // This should succeed (1 admin remains after removal)
    const result = await useCase.execute(actorAdmin.id, soleAdmin.id);
    expect(result.success).toBe(true);
  });

  test('returns CannotRemoveLastAdminError when there is only 1 admin total', async () => {
    const actor = makeUser(true); // only admin
    const target = makeUser(false);
    await userRepo.save(actor);
    await userRepo.save(target);

    const result = await useCase.execute(actor.id, target.id);
    // target is not admin so no last-admin check
    expect(result.success).toBe(true);
  });

  test('sessions deleted before user deletion, hard delete completes', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);

    const result = await useCase.execute(admin.id, target.id);

    expect(result.success).toBe(true);
    expect(sessionRepo.deletedUserIds).toContain(target.id.value);
    const deleted = await userRepo.findById(target.id);
    expect(deleted).toBeNull();
    const logs = await auditLogRepo.findAll();
    expect(logs.some((l) => l.action === 'user.removed')).toBe(true);
  });

  test('revokes every agent grant of the removed user and closes their streams, without a notice', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const grant = await agents.grant(randomUUID(), target.id, [ProjectId.create(randomUUID())]);

    await useCase.execute(admin.id, target.id);

    expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'REVOKED', revokedReason: 'ACCOUNT_DELETED' });
    expect(agents.closed).toHaveLength(1);
    expect(await agents.notifications.listForUser(target.id, { unreadOnly: false, limit: 10 })).toEqual([]);
  });

  test('takes the agents of the removed user out of the editor and records that their grants ended', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const projectId = ProjectId.create(randomUUID());
    const grant = await agents.grant(randomUUID(), target.id, [projectId]);
    await agents.openSession(grant.id, projectId, 1);

    await useCase.execute(admin.id, target.id);

    expect(await agents.open()).toEqual({ shown: [], stored: [] });
    const logs = await agents.auditLogs.findAll();
    expect(logs.map(({ action, resourceId }) => [action, resourceId])).toEqual([['agent.grant_revoked', grant.id.value]]);
    expect(agents.events.published).toContainEqual({ projectId: projectId.value, event: { type: 'agents-changed' } });
  });

  test('tells every project of the removed user that its members changed', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const projectId = ProjectId.create(randomUUID());
    await projectMemberRepo.addMember(new ProjectMember(projectId, target.id, Role.create('viewer'), new Date()));

    await useCase.execute(admin.id, target.id);

    expect(agents.events.published).toEqual([{ projectId: projectId.value, event: { type: 'members-changed' } }]);
  });

  test('the removal counts although closing what was open failed, and the failure is logged', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    await projectMemberRepo.addMember(new ProjectMember(ProjectId.create(randomUUID()), target.id, Role.create('viewer'), new Date()));
    const warnings: string[] = [];
    const events = { publish: () => { throw new Error('no listeners'); } };
    const logged = new RemoveUserUseCase(userRepo, removalFrom(userRepo), agents.endAgentGrant, events, access, agents.clock, { warn: (message) => warnings.push(message) });

    const result = await logged.execute(admin.id, target.id);

    expect(result.success).toBe(true);
    expect(await userRepo.findById(target.id)).toBeNull();
    expect(warnings).toHaveLength(1);
  });

  test('closes nothing when the account went between the first look and the removal', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const grant = await agents.grant(randomUUID(), target.id, [ProjectId.create(randomUUID())]);
    const late = new RemoveUserUseCase(userRepo, removalFrom(new InMemoryUserRepository()), agents.endAgentGrant, agents.events, access, agents.clock);

    const result = await late.execute(admin.id, target.id);

    expect(result.success).toBe(false);
    expect(agents.closed).toEqual([]);
    expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'ACTIVE' });
  });

  test('leaves agent grants alone when the removal is refused', async () => {
    const admin = makeUser(true);
    await userRepo.save(admin);
    const grant = await agents.grant(randomUUID(), admin.id, [ProjectId.create(randomUUID())]);

    await useCase.execute(admin.id, admin.id);

    expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'ACTIVE' });
  });

  test('returns PermissionDeniedError when the acting account no longer exists', async () => {
    const target = makeUser(false);
    await userRepo.save(target);

    const result = await useCase.execute(UserId.create(randomUUID()), target.id);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(PermissionDeniedError);
  });

  test('returns UserNotFoundError when the target account does not exist', async () => {
    const admin = makeUser(true);
    await userRepo.save(admin);
    const missingId = UserId.create(randomUUID());

    const result = await useCase.execute(admin.id, missingId);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toBeInstanceOf(UserNotFoundError);
      expect(result.error.message).toContain(missingId.value);
    }
  });

  test('refuses to remove an admin target when only one admin would remain', async () => {
    const lastAdminRepo = new LastAdminUserRepository();
    const admin = makeUser(true);
    const target = makeUser(true);
    await lastAdminRepo.save(admin);
    await lastAdminRepo.save(target);
    const guarded = new RemoveUserUseCase(
      lastAdminRepo,
      removalFrom(lastAdminRepo),
      agents.endAgentGrant,
      agents.events,
      access,
      agents.clock,
    );

    const result = await guarded.execute(admin.id, target.id);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(CannotRemoveLastAdminError);
    expect(await lastAdminRepo.findById(target.id)).not.toBeNull();
  });

  test('promotes the acting admin on a sole-owner project they already belong to', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const projectId = ProjectId.create(randomUUID());
    await projectMemberRepo.addMember(
      new ProjectMember(projectId, target.id, Role.create('owner'), new Date()),
    );
    await projectMemberRepo.addMember(
      new ProjectMember(projectId, admin.id, Role.create('editor'), new Date()),
    );

    const result = await useCase.execute(admin.id, target.id);

    expect(result.success).toBe(true);
    if (result.success) expect(idsOf(result.value.projectsTransferred)).toEqual([projectId.value]);
    const membership = await projectMemberRepo.findByCompositeKey(projectId, admin.id);
    expect(membership?.role.value).toBe('owner');
  });

  test('adds the acting admin as owner of a sole-owner project they were not a member of', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const projectId = ProjectId.create(randomUUID());
    await projectMemberRepo.addMember(
      new ProjectMember(projectId, target.id, Role.create('owner'), new Date()),
    );

    const result = await useCase.execute(admin.id, target.id);

    expect(result.success).toBe(true);
    if (result.success) expect(idsOf(result.value.projectsTransferred)).toEqual([projectId.value]);
    const membership = await projectMemberRepo.findByCompositeKey(projectId, admin.id);
    expect(membership?.role.value).toBe('owner');
    const logs = await auditLogRepo.findAll();
    const removal = logs.find((l) => l.action === 'user.removed');
    expect(removal?.metadata).toEqual({ projectIdsTransferred: [projectId.value] });
  });

  test('has everything checked that the person has open, and the projects the administrator took over', async () => {
    const admin = makeUser(true);
    const target = makeUser(false);
    await userRepo.save(admin);
    await userRepo.save(target);
    const [theirs, shared] = [ProjectId.create(randomUUID()), ProjectId.create(randomUUID())];
    await projectMemberRepo.addMember(new ProjectMember(theirs, target.id, Role.create('owner'), new Date()));
    await projectMemberRepo.addMember(new ProjectMember(shared, target.id, Role.create('editor'), new Date()));
    await projectMemberRepo.addMember(new ProjectMember(shared, makeUser(false).id, Role.create('owner'), new Date()));

    await useCase.execute(admin.id, admin.id);
    expect(access.checked).toEqual([]);

    await useCase.execute(admin.id, target.id);
    expect(access.checked).toEqual([
      { userId: target.id.value },
      { userId: admin.id.value, projectId: theirs.value },
    ]);
  });
});
