import { saveAuditBestEffort, recordAuditSuccess, recordAuthorizationDenial } from '../../src/use-cases/audit-recording';
import { AuditLog } from '../../src/entities/audit-log';
import { AuditLogId } from '../../src/value-objects/ids/audit-log-id';
import { UserId } from '../../src/value-objects/ids/user-id';
import { ProjectId } from '../../src/value-objects/ids/project-id';
import { InMemoryAuditLogRepository } from '../ports/admin/in-memory-audit-log.repository';
import { AuditLogRepository } from '../../src/ports/admin/audit-log.repository';
import { randomUUID } from 'crypto';

function makeAuditLog(): AuditLog {
  const id = randomUUID();
  return new AuditLog(AuditLogId.create(id), UserId.create(randomUUID()), null, 'test.action', 'User', id, new Date(), {});
}

describe('saveAuditBestEffort', () => {
  it('persists the record when build + save succeed', async () => {
    const repo = new InMemoryAuditLogRepository();
    await saveAuditBestEffort(repo, () => makeAuditLog());
    expect(await repo.findAll()).toHaveLength(1);
  });

  it('swallows a SAVE failure (never throws) and logs it', async () => {
    const warn = jest.fn();
    const repo = { save: jest.fn().mockRejectedValue(new Error('db down')) } as unknown as AuditLogRepository;
    await expect(saveAuditBestEffort(repo, () => makeAuditLog(), { warn })).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });

  it('swallows a CONSTRUCTION failure (never throws) and logs it — the best-effort boundary covers building the record, not just saving it', async () => {
    const warn = jest.fn();
    const save = jest.fn();
    const repo = { save } as unknown as AuditLogRepository;
    await expect(
      saveAuditBestEffort(repo, () => { throw new Error('construct fail'); }, { warn }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
});

describe('recordAuditSuccess', () => {
  it('persists a governance record with the given fields and origin metadata', async () => {
    const repo = new InMemoryAuditLogRepository();
    const actorId = UserId.create(randomUUID());
    const projectId = ProjectId.create(randomUUID());

    await recordAuditSuccess(repo, {
      actorId,
      projectId,
      action: 'file.created',
      resourceType: 'FileNode',
      resourceId: 'node-1',
      metadata: { path: '/a.adoc' },
      context: { ipAddress: '203.0.113.7', userAgent: 'jest' },
    });

    const [log] = await repo.findAll();
    expect(log.userId?.value).toBe(actorId.value);
    expect(log.projectId?.value).toBe(projectId.value);
    expect(log.action).toBe('file.created');
    expect(log.resourceType).toBe('FileNode');
    expect(log.resourceId).toBe('node-1');
    expect(log.metadata).toEqual({ path: '/a.adoc', origin: { ipAddress: '203.0.113.7', userAgent: 'jest' } });
  });

  it('defaults metadata to an empty (origin-less) object when omitted', async () => {
    const repo = new InMemoryAuditLogRepository();
    await recordAuditSuccess(repo, {
      actorId: UserId.create(randomUUID()),
      projectId: null,
      action: 'auth.registered',
      resourceType: 'User',
      resourceId: 'u1',
    });
    const [log] = await repo.findAll();
    expect(log.projectId).toBeNull();
    expect(log.metadata).toEqual({});
  });

  it('is best-effort: a save failure never throws and is logged', async () => {
    const warn = jest.fn();
    const repo = { save: jest.fn().mockRejectedValue(new Error('db down')) } as unknown as AuditLogRepository;
    await expect(
      recordAuditSuccess(repo, {
        actorId: null, projectId: null, action: 'a', resourceType: 'User', resourceId: 'x',
      }, { warn }),
    ).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
  });
});

describe('recordAuthorizationDenial', () => {
  const PROJECT = ProjectId.create(randomUUID());

  /** A refusal of a person to open a file. */
  const denialOf = (actorId: UserId) => ({ actorId, projectId: PROJECT, resourceType: 'FileNode', resourceId: 'node-1', reason: 'not_a_project_member' });

  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('records who was refused what, for which project and why', async () => {
    const repo = new InMemoryAuditLogRepository();
    const actorId = UserId.create(randomUUID());

    await recordAuthorizationDenial(repo, { ...denialOf(actorId), context: { ipAddress: '203.0.113.7' } });

    expect(await repo.findAll()).toEqual([expect.objectContaining({
      userId: actorId,
      projectId: PROJECT,
      action: 'authz.denied',
      resourceType: 'FileNode',
      resourceId: 'node-1',
      metadata: { reason: 'not_a_project_member', origin: { ipAddress: '203.0.113.7' } },
    })]);
  });

  it('records a refusal without a project when the project cannot be named, and says which one was asked for', async () => {
    const repo = new InMemoryAuditLogRepository();
    const save = repo.save.bind(repo);
    jest.spyOn(repo, 'save').mockImplementation(async (entry) => {
      if (entry.projectId !== null) throw new Error('no such project');
      await save(entry);
    });
    const warn = jest.fn();

    await recordAuthorizationDenial(repo, denialOf(UserId.create(randomUUID())), { warn });

    expect(await repo.findAll()).toEqual([expect.objectContaining({
      projectId: null,
      resourceId: 'node-1',
      metadata: { reason: 'not_a_project_member', projectId: PROJECT.value },
    })]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([[PROJECT, 2], [null, 1]])('logs a refusal that cannot be recorded at all (project %p)', async (projectId, tries) => {
    const repo = new InMemoryAuditLogRepository();
    const error = new Error('db down');
    const save = jest.spyOn(repo, 'save').mockRejectedValue(error);
    const warn = jest.fn();

    await recordAuthorizationDenial(repo, { ...denialOf(UserId.create(randomUUID())), projectId }, { warn });

    expect(save).toHaveBeenCalledTimes(tries);
    expect(new Set(save.mock.calls.map(([entry]) => entry.id.value)).size).toBe(1);
    expect(warn.mock.calls).toEqual([['failed to record audit event', { error }]]);
  });

  it('records at most 60 refusals of a person in a minute, and logs once how many more there were', async () => {
    const repo = new InMemoryAuditLogRepository();
    const [busy, other] = [UserId.create(randomUUID()), UserId.create(randomUUID())];
    const warn = jest.fn();

    await Promise.all(Array.from({ length: 65 }, () => recordAuthorizationDenial(repo, denialOf(busy), { warn })));
    await recordAuthorizationDenial(repo, denialOf(busy));
    await recordAuthorizationDenial(repo, denialOf(other), { warn });
    expect(await repo.findByUserId(busy)).toHaveLength(60);
    expect(await repo.findByUserId(other)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(60_000);
    expect(warn.mock.calls).toEqual([['refused requests were left out of the audit log', { actorId: busy.value, leftOut: 6 }]]);

    await recordAuthorizationDenial(repo, denialOf(busy), { warn });
    expect(await repo.findByUserId(busy)).toHaveLength(61);
    jest.advanceTimersByTime(60_000);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });
});
