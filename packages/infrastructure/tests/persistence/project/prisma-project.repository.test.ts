import { ProjectRepository, UserRepository, ProjectName, Role, Project, Timestamps, FileNodeType, FilePath } from '@asciidocollab/domain';
import { PrismaClient } from '@prisma/client';
import { PrismaProjectRepository } from '../../../src/persistence/project/prisma-project.repository';
import { PrismaProjectMemberRepository } from '../../../src/persistence/project/prisma-project-member.repository';
import { PrismaFileNodeRepository } from '../../../src/persistence/file-tree/prisma-file-node.repository';
import { PrismaUserRepository } from '../../../src/persistence/user/prisma-user.repository';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';
import { createTestUser, createTestProject, createTestProjectMember, createTestFileNode, createTestAuditLog } from '../../helpers/test-data';
import { ProjectId, UserId } from '@asciidocollab/domain';

/** What the audit log says of a project's deletion. */
const deletionOf = (project: Project, userId: UserId | null = null) =>
  createTestAuditLog(userId, { action: 'project.deleted', resourceType: 'Project', resourceId: project.id.value });

/** The folder that every project has. */
const rootFolderOf = ({ id }: Project) => createTestFileNode(id, { type: FileNodeType.create('folder'), path: FilePath.create('/') });

describe('PrismaProjectRepository', () => {
  let container: TestContainer;
  let client: PrismaClient;
  let repo: ProjectRepository;
  let userRepo: UserRepository;

  beforeAll(async () => {
    container = await startTestContainer();
    client = container.client;
    repo = new PrismaProjectRepository(client);
    userRepo = new PrismaUserRepository(client);
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  beforeEach(async () => {
    await client.projectMember.deleteMany();
    await client.project.deleteMany();
    await client.user.deleteMany();
  });

  it('should save and find a project by id', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject();
    await repo.save(project);

    const found = await repo.findById(project.id);
    expect(found).not.toBeNull();
    expect(found!.id.value).toBe(project.id.value);
  });

  describe('create', () => {
    it('stores the project with its root folder, its owner and the audit entry', async () => {
      const [creator, project] = [createTestUser(), createTestProject()];
      await userRepo.save(creator);
      const rootFolder = rootFolderOf(project);
      const owner = createTestProjectMember(project.id, creator.id, { role: Role.create('owner') });

      expect(await repo.create(project, rootFolder, owner, createTestAuditLog(creator.id, { projectId: project.id }))).toBe(true);

      const stored = await client.project.findUnique({ where: { id: project.id.value }, include: { fileNodes: true, members: true, auditLogs: true } });
      expect(stored).toMatchObject({
        fileNodes: [{ id: rootFolder.id.value, path: '/', type: 'FOLDER' }],
        members: [{ userId: creator.id.value, role: 'OWNER' }],
        auditLogs: [{ userId: creator.id.value }],
      });
    });

    it('stores nothing for an owner without an account', async () => {
      const project = createTestProject();
      const owner = createTestProjectMember(project.id, UserId.create('00000000-0000-4000-8000-000000000002'));

      expect(await repo.create(project, rootFolderOf(project), owner, createTestAuditLog(null))).toBe(false);
      expect(await client.project.count()).toBe(0);
    });

    it('stores nothing when the last row cannot be written', async () => {
      const [creator, project] = [createTestUser(), createTestProject()];
      await userRepo.save(creator);
      const entry = createTestAuditLog(creator.id);
      await client.auditLog.create({ data: { id: entry.id.value, action: 'taken', resourceType: 'Project', resourceId: project.id.value } });

      const creating = repo.create(project, rootFolderOf(project), createTestProjectMember(project.id, creator.id), entry);
      await expect(creating).rejects.toThrow();
      expect(await client.project.count()).toBe(0);
      expect(await client.fileNode.count({ where: { projectId: project.id.value } })).toBe(0);
    });
  });

  it('should return null when finding by non-existent id', async () => {
    const result = await repo.findById(ProjectId.create('00000000-0000-4000-8000-000000000001'));
    expect(result).toBeNull();
  });

  /** A saved project with its root folder. */
  async function savedProject() {
    const project = createTestProject();
    await repo.save(project);
    const root = createTestFileNode(project.id, { type: FileNodeType.create('folder'), path: FilePath.create('/'), name: 'root' });
    const nodes = new PrismaFileNodeRepository(client);
    await nodes.save(root);
    return { project, root, nodes };
  }

  /** How often its deletion is in the audit log. */
  const recorded = (project: Project) => client.auditLog.count({ where: { action: 'project.deleted', resourceId: project.id.value } });

  describe('deleting a project with its files', () => {
    it('takes the files away while nobody else sees the project gone yet', async () => {
      const { project, root, nodes } = await savedProject();
      let isThereMeanwhile = false;

      const isDeleted = await repo.deleteWithFiles(project.id, async () => {
        isThereMeanwhile = (await repo.findById(project.id)) !== null;
      }, deletionOf(project));

      expect([isDeleted, isThereMeanwhile]).toEqual([true, true]);
      expect(await recorded(project)).toBe(1);
      expect(await repo.findById(project.id)).toBeNull();
      expect(await nodes.findById(root.id)).toBeNull();
    });

    it('deletes nothing when the files can not be taken away', async () => {
      const { project, root, nodes } = await savedProject();
      await expect(repo.deleteWithFiles(project.id, async () => { throw new Error('disk'); }, deletionOf(project))).rejects.toThrow('disk');
      expect(await recorded(project)).toBe(0);
      expect(await repo.findById(project.id)).not.toBeNull();
      expect(await nodes.findById(root.id)).not.toBeNull();
    });

    it('takes nothing away for a project that is not there', async () => {
      const takeAway = jest.fn(async () => {});
      const project = createTestProject();
      expect(await repo.deleteWithFiles(project.id, takeAway, deletionOf(project))).toBe(false);
      expect(takeAway).not.toHaveBeenCalled();
      expect(await recorded(project)).toBe(0);
    });

    it('deletes nothing and takes nothing away when the deletion can not be recorded', async () => {
      const { project, root, nodes } = await savedProject();
      const takeAway = jest.fn(async () => {});
      // Nobody has this id.
      const entry = deletionOf(project, UserId.create('00000000-0000-4000-8000-000000000009'));
      await expect(repo.deleteWithFiles(project.id, takeAway, entry)).rejects.toThrow();
      expect(takeAway).not.toHaveBeenCalled();
      expect(await nodes.findById(root.id)).not.toBeNull();
    });

    it('waits for a write into one of its files', async () => {
      const { project, root, nodes } = await savedProject();
      const order: string[] = [];
      let deleting: Promise<boolean> | undefined;
      await nodes.whileInPlace(root.id, async () => {
        deleting = repo.deleteWithFiles(project.id, async () => { order.push('taken away'); }, deletionOf(project));
        await new Promise((resolve) => setTimeout(resolve, 200));
        order.push('written');
      });
      expect(await deleting).toBe(true);
      expect(order).toEqual(['written', 'taken away']);
    });

    it('keeps work on the project from running until it is over', async () => {
      const { project } = await savedProject();
      const work = jest.fn(async () => 'done');
      await repo.deleteWithFiles(project.id, async () => {
        await expect(repo.whileThere(project.id, work, 50)).rejects.toThrow();
      }, deletionOf(project));
      expect(await repo.whileThere(project.id, work)).toBeNull();
      expect(work).not.toHaveBeenCalled();
    });

    it('waits for work on a project that is there', async () => {
      const { project } = await savedProject();
      const order: string[] = [];
      let deleting: Promise<boolean> | undefined;
      const worked = await repo.whileThere(project.id, async () => {
        deleting = repo.deleteWithFiles(project.id, async () => { order.push('taken away'); }, deletionOf(project));
        await new Promise((resolve) => setTimeout(resolve, 200));
        order.push('worked');
        return 1;
      });
      expect(worked).toEqual({ value: 1 });
      expect(await deleting).toBe(true);
      expect(order).toEqual(['worked', 'taken away']);
    });
  });

  it('should delete a project', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject();
    await repo.save(project);

    await repo.delete(project.id);
    const found = await repo.findById(project.id);
    expect(found).toBeNull();
  });

  it('should update an existing project on save', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject();
    await repo.save(project);

    const updatedProject = createTestProject({ id: project.id, name: ProjectName.create('Updated Project') });
    await repo.save(updatedProject);

    const found = await repo.findById(project.id);
    expect(found).not.toBeNull();
  });

  it('should handle delete of non-existent entity gracefully', async () => {
    const nonExistentId = ProjectId.create('00000000-0000-4000-8000-000000000002');
    await expect(repo.delete(nonExistentId)).resolves.not.toThrow();
  });

  it('should persist and retrieve tags as JSON', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject({ tags: ['tag1', 'tag2', 'tag3'] });
    await repo.save(project);

    const found = await repo.findById(project.id);
    expect(found).not.toBeNull();
  });

  it('round-trips the main file node and a supported document language', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject();
    await repo.save(project);
    const fileNodeRepo = new PrismaFileNodeRepository(client);
    // A file may not sit at the root, so the main file hangs off a root folder.
    const root = createTestFileNode(project.id, { name: 'root', type: FileNodeType.create('folder'), path: FilePath.create('/') });
    await fileNodeRepo.save(root);
    const mainFile = createTestFileNode(project.id, { parentId: root.id, name: 'book.adoc', path: FilePath.create('/book.adoc') });
    await fileNodeRepo.save(mainFile);

    const configured = new Project(
      project.id,
      ProjectName.create('Configured Project'),
      'A described project',
      ['docs', 'pdf'],
      null,
      new Timestamps(project.createdAt, new Date()),
      null,
      mainFile.id,
      'pt',
    );
    await repo.save(configured);

    const found = await repo.findById(project.id);
    expect(found).not.toBeNull();
    expect(found!.mainFileNodeId).not.toBeNull();
    expect(found!.mainFileNodeId!.value).toBe(mainFile.id.value);
    expect(found!.language).toBe('pt');
    expect(found!.name.value).toBe('Configured Project');
    expect(found!.description).toBe('A described project');
    expect(found!.tags).toEqual(['docs', 'pdf']);
    expect(found!.archivedAt).toBeNull();
  });

  it('treats a stored language outside the supported set as unset', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject();
    await repo.save(project);
    // The column is free text, so a value the domain would reject can already be in the database.
    // Loading must degrade to "unset" rather than throw and make the project unreadable.
    await client.project.update({ where: { id: project.id.value }, data: { language: 'klingon' } });

    expect((await repo.findById(project.id))!.language).toBeNull();

    // A supported code stored the same way survives, so the guard is not just returning null.
    await client.project.update({ where: { id: project.id.value }, data: { language: 'uk' } });
    expect((await repo.findById(project.id))!.language).toBe('uk');
  });

  it('degrades a non-array stored tags value to an empty list and drops non-string entries', async () => {
    const owner = createTestUser();
    await userRepo.save(owner);
    const project = createTestProject({ tags: ['keep'] });
    await repo.save(project);

    await client.project.update({ where: { id: project.id.value }, data: { tags: 'keep,me' } });
    expect((await repo.findById(project.id))!.tags).toEqual([]);

    await client.project.update({ where: { id: project.id.value }, data: { tags: ['keep', 7, null, 'me'] } });
    expect((await repo.findById(project.id))!.tags).toEqual(['keep', 'me']);
  });

  it('findByMemberId returns active projects for a member and excludes archived ones', async () => {
    const memberRepo = new PrismaProjectMemberRepository(client);
    const user = createTestUser();
    await userRepo.save(user);
    const active = createTestProject();
    const archived = createTestProject();
    await repo.save(active);
    await repo.save(archived);
    await memberRepo.addMember(createTestProjectMember(active.id, user.id, { role: Role.create('owner') }));
    await memberRepo.addMember(createTestProjectMember(archived.id, user.id, { role: Role.create('owner') }));
    await repo.archive(archived.id, new Date());

    const activePage = await repo.findByMemberId(user.id, { page: 1, limit: 10 });
    expect(activePage.total).toBe(1);
    expect(activePage.projects[0].id.value).toBe(active.id.value);
    expect(activePage.totalPages).toBe(1);

    const archivedPage = await repo.findByMemberId(user.id, { page: 1, limit: 10 }, true);
    expect(archivedPage.total).toBe(1);
    expect(archivedPage.projects[0].id.value).toBe(archived.id.value);
  });

  it('archive sets and restore clears the archived flag', async () => {
    const memberRepo = new PrismaProjectMemberRepository(client);
    const user = createTestUser();
    await userRepo.save(user);
    const project = createTestProject();
    await repo.save(project);
    await memberRepo.addMember(createTestProjectMember(project.id, user.id, { role: Role.create('owner') }));

    await repo.archive(project.id, new Date());
    const afterArchive = await repo.findByMemberId(user.id, { page: 1, limit: 10 }, true);
    expect(afterArchive.total).toBe(1);

    await repo.restore(project.id);
    const activeAfterRestore = await repo.findByMemberId(user.id, { page: 1, limit: 10 });
    const archivedAfterRestore = await repo.findByMemberId(user.id, { page: 1, limit: 10 }, true);
    expect(activeAfterRestore.total).toBe(1);
    expect(archivedAfterRestore.total).toBe(0);
  });
});
