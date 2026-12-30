import {
  IgnoredIssueRepository,
  UserRepository,
  ProjectRepository,
  FileNodeRepository,
  IgnoredIssue,
  IgnoredIssueId,
  type IgnoredIssueContent,
  User,
  FileNode,
} from '@asciidocollab/domain';
import { PrismaClient } from '@prisma/client';
import { PrismaIgnoredIssueRepository } from '../../../src/persistence/grammar/prisma-ignored-issue.repository';
import { PrismaUserRepository } from '../../../src/persistence/user/prisma-user.repository';
import { PrismaProjectRepository } from '../../../src/persistence/project/prisma-project.repository';
import { PrismaFileNodeRepository } from '../../../src/persistence/file-tree/prisma-file-node.repository';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';
import { createTestUser, createTestProject, createTestFileNode } from '../../helpers/test-data';
import { FileNodeType, FilePath } from '@asciidocollab/domain';
import { randomUUID } from 'node:crypto';

describe('PrismaIgnoredIssueRepository', () => {
  let container: TestContainer;
  let client: PrismaClient;
  let repo: IgnoredIssueRepository;
  let userRepo: UserRepository;
  let projectRepo: ProjectRepository;
  let fileNodeRepo: FileNodeRepository;

  beforeAll(async () => {
    container = await startTestContainer();
    client = container.client;
    repo = new PrismaIgnoredIssueRepository(client);
    userRepo = new PrismaUserRepository(client);
    projectRepo = new PrismaProjectRepository(client);
    fileNodeRepo = new PrismaFileNodeRepository(client);
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  beforeEach(async () => {
    await client.ignoredIssue.deleteMany();
    await client.fileNode.deleteMany();
    await client.project.deleteMany();
    await client.user.deleteMany();
  });

  const GRAMMER: IgnoredIssueContent = { rule: 'SpellCheck', text: 'grammer', before: 'this is', after: '😀 at work' };

  /** A user, and a project with two files. */
  async function setup(): Promise<{ user: User; document: FileNode; chapter: FileNode }> {
    const user = createTestUser();
    await userRepo.save(user);
    const project = createTestProject();
    await projectRepo.save(project);
    const root = createTestFileNode(project.id, { type: FileNodeType.create('folder'), path: FilePath.create('/root') });
    await fileNodeRepo.save(root);
    const document = createTestFileNode(project.id, { parentId: root.id, name: 'doc.adoc', path: FilePath.create('/root/doc.adoc') });
    const chapter = createTestFileNode(project.id, { parentId: root.id, name: 'chapter.adoc', path: FilePath.create('/root/chapter.adoc') });
    await fileNodeRepo.save(document);
    await fileNodeRepo.save(chapter);
    return { user, document, chapter };
  }

  /** A record made at a given second. */
  function record(user: User, document: FileNode, content: IgnoredIssueContent, second = 0): IgnoredIssue {
    const id = IgnoredIssueId.create(randomUUID());
    return new IgnoredIssue(id, user.id, document.id, content, new Date(Date.UTC(2026, 0, 1, 0, 0, second)));
  }

  it('returns what was saved in every file of the project, oldest first', async () => {
    const { user, document, chapter } = await setup();
    const later = record(user, document, GRAMMER, 2);
    const earlier = record(user, chapter, GRAMMER, 1);
    await repo.add(later, document.projectId, 10);
    await repo.add(earlier, document.projectId, 10);
    expect(await repo.listByUserAndProject(user.id, document.projectId)).toEqual([earlier, later]);
  });

  it('keeps users and projects apart, also when it removes the oldest', async () => {
    const one = await setup();
    const two = await setup();
    await repo.add(record(one.user, one.document, GRAMMER), one.document.projectId, 1);
    await repo.add(record(two.user, one.document, GRAMMER), one.document.projectId, 1);
    await repo.add(record(one.user, two.document, GRAMMER), two.document.projectId, 1);
    expect(await repo.listByUserAndProject(one.user.id, one.document.projectId)).toHaveLength(1);
    expect(await repo.listByUserAndProject(two.user.id, one.document.projectId)).toHaveLength(1);
    expect(await repo.listByUserAndProject(two.user.id, two.document.projectId)).toEqual([]);
  });

  it('keeps the first record when the same issue is saved again, also at the same moment', async () => {
    const { user, document } = await setup();
    const first = record(user, document, GRAMMER);
    await repo.add(first, document.projectId, 10);
    await Promise.all([1, 2, 3].map((second) => repo.add(record(user, document, GRAMMER, second), document.projectId, 10)));
    expect(await repo.listByUserAndProject(user.id, document.projectId)).toEqual([first]);
  });

  it('tells apart issues whose fields join to the same words', async () => {
    const { user, document } = await setup();
    await repo.add(record(user, document, { rule: 'R', text: 'a', before: 'b', after: '' }), document.projectId, 10);
    await repo.add(record(user, document, { rule: 'R', text: 'a', before: '', after: 'b' }), document.projectId, 10);
    expect(await repo.listByUserAndProject(user.id, document.projectId)).toHaveLength(2);
  });

  it('removes the oldest records beyond the limit', async () => {
    const { user, document } = await setup();
    const records = ['one', 'two', 'three'].map((text, second) => record(user, document, { ...GRAMMER, text }, second));
    for (const issue of records) await repo.add(issue, document.projectId, 2);
    expect(await repo.listByUserAndProject(user.id, document.projectId)).toEqual(records.slice(1));
  });

  it('stores the longest text that is allowed', async () => {
    const { user, document } = await setup();
    const issue = record(user, document, { rule: 'x'.repeat(100), text: 'é'.repeat(2000), before: 'é'.repeat(100), after: '' });
    await repo.add(issue, document.projectId, 10);
    expect(await repo.listByUserAndProject(user.id, document.projectId)).toEqual([issue]);
  });

  it('goes with the file and with the user', async () => {
    const { user, document, chapter } = await setup();
    await repo.add(record(user, document, GRAMMER), document.projectId, 10);
    await repo.add(record(user, chapter, GRAMMER), document.projectId, 10);
    await client.fileNode.delete({ where: { id: document.id.value } });
    expect(await client.ignoredIssue.count()).toBe(1);
    await client.user.delete({ where: { id: user.id.value } });
    expect(await client.ignoredIssue.count()).toBe(0);
  });
});
