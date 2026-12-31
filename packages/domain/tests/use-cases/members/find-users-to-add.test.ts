import { FindUsersToAddUseCase } from '../../../src/use-cases/members/find-users-to-add';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { ProjectMember } from '../../../src/entities/project-member';
import { User } from '../../../src/entities/user';
import { PermissionDeniedError } from '../../../src/errors/common/permission-denied';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Role } from '../../../src/value-objects/identity/role';

const PROJECT = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');

/** Builds the id of the n-th person. */
function person(number: number): UserId {
  return UserId.create(`550e8400-e29b-41d4-a716-4466554400${String(number).padStart(2, '0')}`);
}

const OWNER = person(1);
const EDITOR = person(2);

describe('finding people to add to a project', () => {
  let users: InMemoryUserRepository;
  let members: InMemoryProjectMemberRepository;
  let auditLog: InMemoryAuditLogRepository;

  async function store(id: UserId, name: string, address: string, emailVerified = true): Promise<void> {
    await users.save(new User(id, Email.create(address), name, 'hash', [], null, null).with({ emailVerified }));
  }

  async function join(id: UserId, role: 'owner' | 'editor'): Promise<void> {
    await members.addMember(new ProjectMember(PROJECT, id, Role.create(role)));
    users.putInProject(PROJECT, id);
  }

  async function namesFor(text: string, required = true): Promise<string[]> {
    const useCase = new FindUsersToAddUseCase(users, members, auditLog, { required });
    const found = await useCase.execute({ actorId: OWNER, projectId: PROJECT, text });
    if (!found.success) throw found.error;
    return found.value.map((user) => user.displayName);
  }

  beforeEach(async () => {
    users = new InMemoryUserRepository();
    members = new InMemoryProjectMemberRepository();
    auditLog = new InMemoryAuditLogRepository();
    await store(OWNER, 'Olive Owner', 'olive@example.com');
    await store(EDITOR, 'Ed Editor', 'ed@example.com');
    await store(person(3), 'Ana Rita', 'ana@example.com');
    await store(person(4), 'Ana Pending', 'pending@example.com', false);
    await join(OWNER, 'owner');
    await join(EDITOR, 'editor');
  });

  test('a part of a name finds the person, without those already in the project', async () => {
    expect(await namesFor('ana')).toEqual(['Ana Rita']);
    expect(await namesFor('ed')).toEqual([]);
  });

  test.each(['ana@example', '@example.com', 'na@example.com', '%@example.com', 'example'])('a part of an address, such as %s, finds nobody', async (text) => {
    expect(await namesFor(text)).toEqual([]);
  });

  test('a whole address finds the person in any case, but nobody already in the project', async () => {
    expect(await namesFor('ANA@example.com')).toEqual(['Ana Rita']);
    expect(await namesFor('ed@example.com')).toEqual([]);
  });

  test('the person with the address comes first and once, also when names hold it', async () => {
    await store(person(5), 'A friend of ana@example.com', 'friend@example.com');
    await store(person(3), 'Ana (ana@example.com)', 'ana@example.com');

    expect(await namesFor('ana@example.com')).toEqual(['Ana (ana@example.com)', 'A friend of ana@example.com']);
  });

  test('never more than ten people, the one with the address included', async () => {
    for (let index = 10; index < 21; index += 1) await store(person(index), `Fan of ana@example.com ${index}`, `fan${index}@example.com`);

    const names = await namesFor('ana@example.com');
    expect(names).toHaveLength(10);
    expect(names[0]).toBe('Ana Rita');
  });

  test('an unverified account is found by neither name nor address, unless verification is not required', async () => {
    expect(await namesFor('pending')).toEqual([]);
    expect(await namesFor('pending@example.com')).toEqual([]);

    expect(await namesFor('pending', false)).toEqual(['Ana Pending']);
    expect(await namesFor('pending@example.com', false)).toEqual(['Ana Pending']);
  });

  test.each([
    { who: 'an editor', actorId: EDITOR, reason: 'insufficient_role' },
    { who: 'somebody outside the project', actorId: person(3), reason: 'not_a_project_member' },
  ])('$who finds nobody, and the refusal is recorded', async ({ actorId, reason }) => {
    const useCase = new FindUsersToAddUseCase(users, members, auditLog, { required: true });

    const found = await useCase.execute({ actorId, projectId: PROJECT, text: 'ana', context: { ipAddress: '192.0.2.7' } });

    expect(found).toEqual({ success: false, error: expect.any(PermissionDeniedError) });
    expect(await auditLog.findByProjectId(PROJECT)).toMatchObject([
      { action: 'authz.denied', userId: actorId, resourceId: PROJECT.value, metadata: { reason, origin: { ipAddress: '192.0.2.7' } } },
    ]);
  });
});
