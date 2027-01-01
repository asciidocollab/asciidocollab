import { DeleteProjectUseCase } from '../../../src/use-cases/project/delete-project';
import { SettleProjectsSetAsideUseCase } from '../../../src/use-cases/project/settle-projects-set-aside';
import { InMemoryProjectRepository } from '../../ports/project/in-memory-project.repository';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';
import { InMemoryCollaborativeRoomCloser } from '../../ports/storage/in-memory-collaborative-room-closer';
import { InMemoryYjsStateStore } from '../../ports/storage/in-memory-yjs-state-store';
import { FilePath } from '../../../src/value-objects/files/file-path';
import { YjsStateId } from '../../../src/value-objects/ids/yjs-state-id';
import { Project } from '../../../src/entities/project';
import { ProjectMember } from '../../../src/entities/project-member';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { ProjectName } from '../../../src/value-objects/project/project-name';
import { Role } from '../../../src/value-objects/identity/role';
import { PermissionDeniedError } from '../../../src/errors/common/permission-denied';
import { ProjectNotFoundError } from '../../../src/errors/project/project-not-found';
import { agentRevocationWorld } from '../../services/agent-revocation-world';
import { InMemoryPendingWebhookDeregistrationRepository } from '../../ports/git/in-memory-pending-webhook-deregistration-repository';

describe('DeleteProjectUseCase', () => {
  let projectRepo: InMemoryProjectRepository;
  let projectMemberRepo: InMemoryProjectMemberRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let useCase: DeleteProjectUseCase;
  let agents: Awaited<ReturnType<typeof agentRevocationWorld>>;

  const ownerId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
  const adminId = UserId.create('550e8400-e29b-41d4-a716-446655440001');
  const projectId = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');

  beforeEach(async () => {
    auditLogRepo = new InMemoryAuditLogRepository();
    projectRepo = new InMemoryProjectRepository(undefined, auditLogRepo);
    projectMemberRepo = new InMemoryProjectMemberRepository();
    agents = await agentRevocationWorld();
    useCase = new DeleteProjectUseCase(projectRepo, projectMemberRepo, auditLogRepo, agents.endAgentGrant);

    const project = new Project(
      projectId, ProjectName.create('To Delete'), null, [], null,
    );
    await projectRepo.save(project);
    await projectMemberRepo.addMember(new ProjectMember(projectId, ownerId, Role.create('owner')));
    await projectMemberRepo.addMember(new ProjectMember(projectId, adminId, Role.create('editor')));
  });

  test('owner deletes project - project removed, audit log created', async () => {
    const result = await useCase.execute(ownerId, projectId);
    expect(result.success).toBe(true);
    const project = await projectRepo.findById(projectId);
    expect(project).toBeNull();
    const logs = await auditLogRepo.findAll();
    expect(logs).toEqual([
      expect.objectContaining({ action: 'project.deleted', resourceType: 'Project', resourceId: projectId.value, userId: ownerId }),
    ]);
  });

  test('takes the project out of every agent grant before deleting it, ending those left with none', async () => {
    const other = ProjectId.create('660e8400-e29b-41d4-a716-446655440002');
    const only = await agents.grant('550e8400-e29b-41d4-a716-446655440a01', ownerId, [projectId]);
    const both = await agents.grant('550e8400-e29b-41d4-a716-446655440a02', adminId, [projectId, other]);
    let coveredAtDeletion: boolean | undefined;
    const deleteRow = projectRepo.delete.bind(projectRepo);
    projectRepo.delete = async (id) => {
      const stored = await agents.grants.findById(both.id);
      coveredAtDeletion = stored?.coversProject(projectId);
      await deleteRow(id);
    };

    await useCase.execute(ownerId, projectId);

    expect(coveredAtDeletion).toBe(false);
    expect(await agents.grants.findById(only.id)).toMatchObject({ state: 'REVOKED', revokedReason: 'NO_PROJECTS' });
    const kept = await agents.grants.findById(both.id);
    expect(kept?.state).toBe('ACTIVE');
    expect(kept?.liveProjectIds()).toEqual([other]);
    // The project's streams close at once; the surviving grant keeps its stream on the other project.
    expect(agents.closed.map((stream) => stream.id)).toEqual([`${only.id.value}:${projectId.value}`, `${both.id.value}:${projectId.value}`]);
    expect(await agents.notifications.countUnread(ownerId)).toBe(1);
  });

  test('a refused deletion changes no agent grant', async () => {
    const grant = await agents.grant('550e8400-e29b-41d4-a716-446655440a01', ownerId, [projectId]);
    await useCase.execute(adminId, projectId);
    expect(await agents.grants.findById(grant.id)).toEqual(grant);
    expect(agents.closed).toEqual([]);
  });

  test('non-owner (admin) cannot delete - returns PermissionDeniedError', async () => {
    const result = await useCase.execute(adminId, projectId);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(PermissionDeniedError);
  });

  test('records an authz.denied audit when actor is not authorized', async () => {
    await useCase.execute(adminId, projectId);

    const auditLogs = await auditLogRepo.findAll();
    const denial = auditLogs.find((l) => l.action === 'authz.denied');
    expect(denial).toBeDefined();
    expect(denial!.resourceType).toBe('Project');
    expect(denial!.resourceId).toBe(projectId.value);
    expect(denial!.metadata.reason).toBe('not_authorized');
  });

  test('unknown project returns ProjectNotFoundError', async () => {
    const unknownId = ProjectId.create('660e8400-e29b-41d4-a716-000000000000');
    const result = await useCase.execute(ownerId, unknownId);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(ProjectNotFoundError);
  });

  test('success event carries request origin when context is provided', async () => {
    await useCase.execute(ownerId, projectId, {
      ipAddress: '203.0.113.7',
      userAgent: 'jest-agent',
    });

    const logs = await auditLogRepo.findAll();
    const deleted = logs.find((l) => l.action === 'project.deleted');
    expect(deleted).toBeDefined();
    expect(deleted!.metadata.origin).toEqual({
      ipAddress: '203.0.113.7',
      userAgent: 'jest-agent',
    });
  });

  test('keeps the project when its deletion can not be recorded, and records none when it can not be deleted', async () => {
    jest.spyOn(auditLogRepo, 'save').mockRejectedValueOnce(new Error('audit db down'));
    await expect(useCase.execute(ownerId, projectId)).rejects.toThrow('audit db down');
    expect(await projectRepo.findById(projectId)).not.toBeNull();

    jest.spyOn(projectRepo, 'delete').mockRejectedValueOnce(new Error('connection lost'));
    await expect(useCase.execute(ownerId, projectId)).rejects.toThrow('connection lost');
    expect(await auditLogRepo.findAll()).toEqual([]);
  });
});

describe('DeleteProjectUseCase with storage cleanup', () => {
  let projectRepo: InMemoryProjectRepository;
  let projectMemberRepo: InMemoryProjectMemberRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let fileStore: InMemoryProjectFileStore;
  let yjsStateStore: InMemoryYjsStateStore;
  let useCase: DeleteProjectUseCase;

  const ownerId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
  const projectId = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');
  const yjsId = YjsStateId.create('770e8400-e29b-41d4-a716-446655440002');

  beforeEach(async () => {
    auditLogRepo = new InMemoryAuditLogRepository();
    projectRepo = new InMemoryProjectRepository(undefined, auditLogRepo);
    projectMemberRepo = new InMemoryProjectMemberRepository();
    fileStore = new InMemoryProjectFileStore();
    yjsStateStore = new InMemoryYjsStateStore();
    const { endAgentGrant } = await agentRevocationWorld();
    useCase = new DeleteProjectUseCase(projectRepo, projectMemberRepo, auditLogRepo, endAgentGrant, fileStore, yjsStateStore);

    const project = new Project(projectId, ProjectName.create('To Delete'), null, [], null);
    await projectRepo.save(project);
    await projectMemberRepo.addMember(new ProjectMember(projectId, ownerId, Role.create('owner')));

    await fileStore.write(projectId, FilePath.create('/file.txt'), Buffer.from('hello'));
    await yjsStateStore.save(projectId, yjsId, Buffer.from([1, 2, 3]));
  });

  test('fileStore.removeProject called on deletion', async () => {
    await useCase.execute(ownerId, projectId);
    const content = await fileStore.read(projectId, FilePath.create('/file.txt'));
    expect(content).toBeNull();
  });

  test('yjsStateStore.deleteAllForProject called on deletion', async () => {
    await useCase.execute(ownerId, projectId);
    const state = await yjsStateStore.load(projectId, yjsId);
    expect(state).toBeNull();
  });
});

/** Has the deletion fail after the files were set aside; `isSaved` when only its answer is lost. */
function loseTheDatabase(projectRepo: InMemoryProjectRepository, isSaved: boolean): void {
  const deleteWithFiles = projectRepo.deleteWithFiles.bind(projectRepo);
  jest.spyOn(projectRepo, 'deleteWithFiles').mockImplementation(async (id, takeAway, entry) => {
    await takeAway();
    if (isSaved) await deleteWithFiles(id, async () => {}, entry);
    throw new Error('connection lost');
  });
}

/** Deletes, and lets the time pass in which the database is asked again. */
async function outcomeOf(removing: Promise<unknown>): Promise<unknown> {
  const outcome = removing.then(() => 'deleted', (error: unknown) => error);
  await jest.advanceTimersByTimeAsync(10_000);
  return outcome;
}

describe('DeleteProjectUseCase cut short or failing', () => {
  const ownerId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
  const projectId = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');
  const text = FilePath.create('/a.adoc');

  /** A project with one file, and the use case that deletes it. */
  async function world() {
    const auditLogRepo = new InMemoryAuditLogRepository();
    const projectRepo = new InMemoryProjectRepository(undefined, auditLogRepo);
    const members = new InMemoryProjectMemberRepository();
    const fileStore = new InMemoryProjectFileStore();
    const logger = { warn: jest.fn() };
    const { endAgentGrant } = await agentRevocationWorld();
    await projectRepo.save(new Project(projectId, ProjectName.create('Book'), null, [], null));
    await members.addMember(new ProjectMember(projectId, ownerId, Role.create('owner')));
    await fileStore.write(projectId, text, Buffer.from('text'));
    const deleting = new DeleteProjectUseCase(projectRepo, members, auditLogRepo, endAgentGrant, fileStore, new InMemoryYjsStateStore(), logger);
    const settling = new SettleProjectsSetAsideUseCase({ projectRepo, auditLogRepo, fileStore, logger });
    return { projectRepo, auditLogRepo, fileStore, logger, settling, remove: () => deleting.execute(ownerId, projectId) };
  }

  test('sets the files aside before the project is gone', async () => {
    const { projectRepo, fileStore, remove } = await world();
    const deleteRow = projectRepo.delete.bind(projectRepo);
    let asideAtDeletion = 0;
    projectRepo.delete = async (id) => {
      const aside = await fileStore.listProjectsSetAside();
      asideAtDeletion = aside.length;
      await deleteRow(id);
    };

    expect(await remove()).toMatchObject({ success: true });

    expect(asideAtDeletion).toBe(1);
    expect(await fileStore.listProjectsSetAside()).toEqual([]);
    expect(fileStore.pathsOf(projectId)).toEqual([]);
  });

  test('keeps the files when the deletion can not be saved', async () => {
    const { projectRepo, fileStore, remove } = await world();
    loseTheDatabase(projectRepo, false);

    await expect(remove()).rejects.toThrow('connection lost');

    expect(fileStore.pathsOf(projectId)).toEqual(['/a.adoc']);
    expect(await fileStore.listProjectsSetAside()).toEqual([]);
  });

  test('keeps the files where they are when the deletion fails before its last step', async () => {
    const { projectRepo, fileStore, remove } = await world();
    jest.spyOn(projectRepo, 'deleteWithFiles').mockRejectedValue(new Error('connection lost'));

    await expect(remove()).rejects.toThrow('connection lost');

    expect(fileStore.pathsOf(projectId)).toEqual(['/a.adoc']);
  });

  test('is done when only the answer of the deletion was lost', async () => {
    const { projectRepo, fileStore, remove } = await world();
    loseTheDatabase(projectRepo, true);

    expect(await remove()).toMatchObject({ success: true });

    expect(fileStore.pathsOf(projectId)).toEqual([]);
    expect(await fileStore.listProjectsSetAside()).toEqual([]);
  });

  describe('when the database goes away while it saves the deletion', () => {
    beforeEach(() => { jest.useFakeTimers(); });
    afterEach(() => { jest.useRealTimers(); });

    test.each([
      ['it kept the project', false, new Error('connection lost'), ['/a.adoc']],
      ['it deleted the project', true, 'deleted', []],
    ])('asks until it answers, and does what is right when %s', async (_what, isSaved, expected, paths) => {
      const { projectRepo, fileStore, logger, remove } = await world();
      loseTheDatabase(projectRepo, isSaved);
      const away = new Error('no database');
      jest.spyOn(projectRepo, 'whileThere').mockRejectedValueOnce(away).mockRejectedValueOnce(away).mockRejectedValueOnce(away);

      expect(await outcomeOf(remove())).toEqual(expected);

      expect(fileStore.pathsOf(projectId)).toEqual(paths);
      expect(await fileStore.listProjectsSetAside()).toEqual([]);
      expect(logger.warn).not.toHaveBeenCalled();
    });

    test.each([
      ['kept the project', false, { putBack: 1, removed: 0, unsettled: 0 }, ['/a.adoc']],
      ['deleted the project', true, { putBack: 0, removed: 1, unsettled: 0 }, []],
    ])('leaves the files set aside without an answer, for the clean-up to settle when the database %s', async (_what, isSaved, settled, paths) => {
      const { projectRepo, fileStore, logger, settling, remove } = await world();
      loseTheDatabase(projectRepo, isSaved);
      const asking = jest.spyOn(projectRepo, 'whileThere').mockRejectedValue(new Error('no database'));

      expect(await outcomeOf(remove())).toEqual(new Error('connection lost'));
      expect(await fileStore.listProjectsSetAside()).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);

      asking.mockRestore();
      expect(await settling.execute()).toEqual(settled);
      expect(fileStore.pathsOf(projectId)).toEqual(paths);
      expect(await fileStore.listProjectsSetAside()).toEqual([]);
    });

    test('leaves files it can not put back to the clean-up', async () => {
      const { projectRepo, fileStore, logger, settling, remove } = await world();
      loseTheDatabase(projectRepo, false);
      const setProjectAside = fileStore.setProjectAside.bind(fileStore);
      let isDiskFailing = true;
      fileStore.setProjectAside = async (id) => {
        const aside = await setProjectAside(id);
        if (aside === null) return null;
        const { putBack } = aside;
        return Object.assign(aside, {
          putBack: async () => {
            if (isDiskFailing) throw new Error('disk full');
            await putBack();
          },
        });
      };

      expect(await outcomeOf(remove())).toEqual(new Error('connection lost'));
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(await fileStore.listProjectsSetAside()).toHaveLength(1);

      isDiskFailing = false;
      expect(await settling.execute()).toEqual({ putBack: 1, removed: 0, unsettled: 0 });
      expect(fileStore.pathsOf(projectId)).toEqual(['/a.adoc']);
    });
  });

  test('removes the files where they are when the disk refuses to set them aside', async () => {
    const { fileStore, logger, remove } = await world();
    fileStore.setProjectAside = async () => { throw new Error('read-only'); };

    expect(await remove()).toMatchObject({ success: true });

    expect(fileStore.pathsOf(projectId)).toEqual([]);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test('is deleted, and goes on removing, when a part of the files can not be removed', async () => {
    const { fileStore, logger, remove } = await world();
    fileStore.removeProject = async () => { throw new Error('read-only'); };

    expect(await remove()).toMatchObject({ success: true });

    expect(await fileStore.listProjectsSetAside()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith('Could not remove all files of a deleted project', expect.objectContaining({ projectId: projectId.value }));
  });

  describe('when the process ends with the files set aside', () => {
    test('the clean-up gives them back to a project that is still there', async () => {
      const { fileStore, settling } = await world();
      await fileStore.setProjectAside(projectId);

      expect(await settling.execute()).toEqual({ putBack: 1, removed: 0, unsettled: 0 });

      expect(fileStore.pathsOf(projectId)).toEqual(['/a.adoc']);
    });

    test('the clean-up removes them when this database deleted the project', async () => {
      const { fileStore, settling, remove } = await world();
      const setProjectAside = fileStore.setProjectAside.bind(fileStore);
      fileStore.setProjectAside = async (id) => {
        await setProjectAside(id);
        return null;
      };
      await remove();
      expect(await fileStore.listProjectsSetAside()).toHaveLength(1);

      expect(await settling.execute()).toEqual({ putBack: 0, removed: 1, unsettled: 0 });

      expect(await fileStore.listProjectsSetAside()).toEqual([]);
      expect(fileStore.pathsOf(projectId)).toEqual([]);
    });

    test('the clean-up keeps them when the database never heard of the project', async () => {
      const { projectRepo, fileStore, logger, settling } = await world();
      await fileStore.setProjectAside(projectId);
      await projectRepo.delete(projectId);

      expect(await settling.execute()).toEqual({ putBack: 0, removed: 0, unsettled: 0 });

      expect(await fileStore.listProjectsSetAside()).toHaveLength(1);
      expect(logger.warn).toHaveBeenCalledTimes(1);
    });

    test('the clean-up leaves a deletion under way alone, and tries again', async () => {
      const { projectRepo, fileStore, logger, settling } = await world();
      await fileStore.setProjectAside(projectId);
      jest.spyOn(projectRepo, 'whileThere').mockRejectedValueOnce(new Error('its deletion is under way'));

      expect(await settling.execute()).toEqual({ putBack: 0, removed: 0, unsettled: 1 });
      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(await settling.execute()).toEqual({ putBack: 1, removed: 0, unsettled: 0 });
    });
  });
});

const CLEANUP_OWNER_ID = UserId.create('550e8400-e29b-41d4-a716-446655440000');
const CLEANUP_EDITOR_ID = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const CLEANUP_PROJECT_ID = ProjectId.create('660e8400-e29b-41d4-a716-446655440001');

/** A deletable project with an owner and an editor, and the use case wired to a cleanup recorder. */
async function projectWithWebhookCleanup(pending: InMemoryPendingWebhookDeregistrationRepository, now: Date) {
  const projectRepo = new InMemoryProjectRepository();
  const projectMemberRepo = new InMemoryProjectMemberRepository();
  await projectRepo.save(new Project(CLEANUP_PROJECT_ID, ProjectName.create('Connected'), null, [], null));
  await projectMemberRepo.addMember(new ProjectMember(CLEANUP_PROJECT_ID, CLEANUP_OWNER_ID, Role.create('owner')));
  await projectMemberRepo.addMember(new ProjectMember(CLEANUP_PROJECT_ID, CLEANUP_EDITOR_ID, Role.create('editor')));
  const { endAgentGrant } = await agentRevocationWorld();
  const useCase = new DeleteProjectUseCase(
    projectRepo, projectMemberRepo, new InMemoryAuditLogRepository(), endAgentGrant, undefined, undefined, undefined, pending, undefined, () => now,
  );
  return { useCase, projectRepo };
}

describe('DeleteProjectUseCase provider webhook cleanup', () => {
  test('records the project webhook for deregistration while the project still exists, before deleting it', async () => {
    const pending = new InMemoryPendingWebhookDeregistrationRepository();
    const now = new Date('2026-12-01T10:00:00Z');
    const { useCase, projectRepo } = await projectWithWebhookCleanup(pending, now);
    let projectExistedWhenRecorded = false;
    const recordForProject = pending.recordForProject.bind(pending);
    pending.recordForProject = async (id, at) => {
      projectExistedWhenRecorded = (await projectRepo.findById(id)) !== null;
      return recordForProject(id, at);
    };

    const result = await useCase.execute(CLEANUP_OWNER_ID, CLEANUP_PROJECT_ID);

    expect(result.success).toBe(true);
    expect(pending.recordedProjects).toEqual([{ projectId: CLEANUP_PROJECT_ID.value, at: now }]);
    expect(projectExistedWhenRecorded).toBe(true);
    expect(await projectRepo.findById(CLEANUP_PROJECT_ID)).toBeNull();
  });

  test('still deletes the project when recording the webhook for deregistration fails', async () => {
    const pending = new InMemoryPendingWebhookDeregistrationRepository();
    pending.failRecording = true;
    const { useCase, projectRepo } = await projectWithWebhookCleanup(pending, new Date());

    const result = await useCase.execute(CLEANUP_OWNER_ID, CLEANUP_PROJECT_ID);

    expect(result.success).toBe(true);
    expect(await projectRepo.findById(CLEANUP_PROJECT_ID)).toBeNull();
  });

  test('records nothing when the caller may not delete the project', async () => {
    const pending = new InMemoryPendingWebhookDeregistrationRepository();
    const { useCase } = await projectWithWebhookCleanup(pending, new Date());

    await useCase.execute(CLEANUP_EDITOR_ID, CLEANUP_PROJECT_ID);

    expect(pending.recordedProjects).toEqual([]);
  });
});

async function deleteWith(roomCloser: InMemoryCollaborativeRoomCloser, actorId = CLEANUP_OWNER_ID) {
  const projectRepo = new InMemoryProjectRepository();
  const projectMemberRepo = new InMemoryProjectMemberRepository();
  await projectRepo.save(new Project(CLEANUP_PROJECT_ID, ProjectName.create('Open'), null, [], null));
  await projectMemberRepo.addMember(new ProjectMember(CLEANUP_PROJECT_ID, CLEANUP_OWNER_ID, Role.create('owner')));
  await projectMemberRepo.addMember(new ProjectMember(CLEANUP_PROJECT_ID, CLEANUP_EDITOR_ID, Role.create('editor')));
  const { endAgentGrant } = await agentRevocationWorld();
  const fileStore = new InMemoryProjectFileStore();
  const removeProject = jest.spyOn(fileStore, 'removeProject');
  const logger = { warn: jest.fn() };
  const useCase = new DeleteProjectUseCase(
    projectRepo, projectMemberRepo, new InMemoryAuditLogRepository(), endAgentGrant, fileStore, undefined, logger as never, undefined, roomCloser,
  );
  const result = await useCase.execute(actorId, CLEANUP_PROJECT_ID);
  return { result, projectRepo, removeProject, logger };
}

describe('DeleteProjectUseCase with people in the project', () => {
  test('disconnects them once the project is gone', async () => {
    let foundAtClosing: Project | null | undefined;
    const world = new InMemoryProjectRepository();
    await world.save(new Project(CLEANUP_PROJECT_ID, ProjectName.create('Open'), null, [], null));
    const members = new InMemoryProjectMemberRepository();
    await members.addMember(new ProjectMember(CLEANUP_PROJECT_ID, CLEANUP_OWNER_ID, Role.create('owner')));
    const { endAgentGrant } = await agentRevocationWorld();
    const observing = new InMemoryCollaborativeRoomCloser(async () => {
      foundAtClosing = await world.findById(CLEANUP_PROJECT_ID);
      return { success: true, value: undefined };
    });

    await new DeleteProjectUseCase(
      world, members, new InMemoryAuditLogRepository(), endAgentGrant, undefined, undefined, undefined, undefined, observing,
    ).execute(CLEANUP_OWNER_ID, CLEANUP_PROJECT_ID);
    await new Promise((resolve) => setImmediate(resolve));

    expect(observing.closedProjects).toEqual([CLEANUP_PROJECT_ID]);
    expect(foundAtClosing).toBeNull();
  });

  test('disconnects nobody when the deletion is refused', async () => {
    const roomCloser = new InMemoryCollaborativeRoomCloser();
    const { result } = await deleteWith(roomCloser, CLEANUP_EDITOR_ID);
    expect(result.success).toBe(false);
    expect(roomCloser.closedProjects).toEqual([]);
  });

  test.each([
    ['answers with an error', async () => ({ success: false as const, error: new Error('unreachable') })],
    ['throws', async () => { throw new Error('unreachable'); }],
  ])('is deleted all the same when the collaboration server %s', async (_name, answer) => {
    const { result, projectRepo, removeProject, logger } = await deleteWith(new InMemoryCollaborativeRoomCloser(answer));
    await new Promise((resolve) => setImmediate(resolve));

    expect(result.success).toBe(true);
    expect(await projectRepo.findById(CLEANUP_PROJECT_ID)).toBeNull();
    expect(removeProject).toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith('Could not disconnect people from the deleted project', {
      projectId: CLEANUP_PROJECT_ID.value,
      error: 'unreachable',
    });
  });

  test('does not wait for a collaboration server that never answers', async () => {
    const { result, removeProject } = await deleteWith(new InMemoryCollaborativeRoomCloser(() => new Promise(() => {})));
    expect(result.success).toBe(true);
    expect(removeProject).toHaveBeenCalled();
  });
});
