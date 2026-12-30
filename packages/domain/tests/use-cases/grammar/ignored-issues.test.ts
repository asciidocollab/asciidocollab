import { AddIgnoredIssueUseCase, MAX_IGNORED_ISSUES_PER_PROJECT } from '../../../src/use-cases/grammar/add-ignored-issue';
import { ListIgnoredIssuesUseCase } from '../../../src/use-cases/grammar/list-ignored-issues';
import { InMemoryIgnoredIssueRepository } from '../../ports/grammar/in-memory-ignored-issue.repository';
import { InMemoryFileNodeRepository } from '../../ports/file-tree/in-memory-file-node.repository';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { IgnoredIssue, type IgnoredIssueContent } from '../../../src/entities/ignored-issue';
import { FileNode } from '../../../src/entities/file-node';
import { FileNodeType } from '../../../src/value-objects/files/file-node-type';
import { FilePath } from '../../../src/value-objects/files/file-path';
import { ProjectMember } from '../../../src/entities/project-member';
import { Role } from '../../../src/value-objects/identity/role';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { FileNodeId } from '../../../src/value-objects/ids/file-node-id';
import { IgnoredIssueId } from '../../../src/value-objects/ids/ignored-issue-id';
import { PermissionDeniedError } from '../../../src/errors/common/permission-denied';
import { ValidationError } from '../../../src/errors/common/validation-error';

const PROJECT = ProjectId.create('11111111-1111-4111-8111-111111111111');
const DOCUMENT = FileNodeId.create('22222222-2222-4222-8222-222222222222');
const CHAPTER = FileNodeId.create('44444444-4444-4444-8444-444444444444');
const EDITOR = UserId.create('55555555-5555-4555-8555-555555555555');
const VIEWER = UserId.create('66666666-6666-4666-8666-666666666666');
const OUTSIDER = UserId.create('77777777-7777-4777-8777-777777777777');

const GRAMMER: IgnoredIssueContent = { rule: 'SpellCheck', text: 'grammer', before: 'this is', after: 'at work' };

describe('ignored grammar issues', () => {
  let repo: InMemoryIgnoredIssueRepository;
  let list: ListIgnoredIssuesUseCase;
  let add: AddIgnoredIssueUseCase;

  beforeEach(async () => {
    repo = new InMemoryIgnoredIssueRepository();
    const fileNodeRepo = new InMemoryFileNodeRepository();
    const memberRepo = new InMemoryProjectMemberRepository();
    const root = FileNodeId.create('33333333-3333-4333-8333-333333333333');
    for (const [id, name] of [[DOCUMENT, 'doc.adoc'], [CHAPTER, 'chapter.adoc']] as const) {
      await fileNodeRepo.save(new FileNode(id, PROJECT, root, name, FileNodeType.create('file'), FilePath.create(`/${name}`)));
    }
    await memberRepo.addMember(new ProjectMember(PROJECT, EDITOR, Role.create('editor'), new Date()));
    await memberRepo.addMember(new ProjectMember(PROJECT, VIEWER, Role.create('viewer'), new Date()));
    list = new ListIgnoredIssuesUseCase(repo, memberRepo);
    add = new AddIgnoredIssueUseCase(repo, fileNodeRepo, memberRepo);
  });

  /** What a user ignored, as file and words. */
  async function ignoredBy(user: UserId): Promise<[string, string][]> {
    const result = await list.execute(user, PROJECT);
    if (!result.success) throw result.error;
    return result.value.map((issue) => [issue.documentId.value, issue.content.text]);
  }

  it('lists nothing before anything is ignored', async () => {
    expect(await ignoredBy(EDITOR)).toEqual([]);
  });

  it('keeps every issue ignored in every file of the project', async () => {
    await add.execute(EDITOR, DOCUMENT, GRAMMER);
    await add.execute(EDITOR, DOCUMENT, { ...GRAMMER, text: 'alot' });
    await add.execute(EDITOR, CHAPTER, GRAMMER);
    expect(await ignoredBy(EDITOR)).toEqual([
      [DOCUMENT.value, 'grammer'],
      [DOCUMENT.value, 'alot'],
      [CHAPTER.value, 'grammer'],
    ]);
  });

  it('keeps one record when the same issue is ignored twice', async () => {
    await add.execute(EDITOR, DOCUMENT, GRAMMER);
    expect(await add.execute(EDITOR, DOCUMENT, { ...GRAMMER })).toEqual({ success: true, value: undefined });
    expect(await ignoredBy(EDITOR)).toHaveLength(1);
  });

  it('shows a member only what they ignored themselves, a viewer included', async () => {
    await add.execute(VIEWER, DOCUMENT, GRAMMER);
    expect(await ignoredBy(VIEWER)).toHaveLength(1);
    expect(await ignoredBy(EDITOR)).toEqual([]);
  });

  it('drops the oldest record beyond the limit', async () => {
    const addToRepo = jest.spyOn(repo, 'add');
    await add.execute(EDITOR, DOCUMENT, GRAMMER);
    expect(addToRepo).toHaveBeenCalledWith(expect.any(IgnoredIssue), PROJECT, MAX_IGNORED_ISSUES_PER_PROJECT);
    const next = new IgnoredIssue(
      IgnoredIssueId.create('88888888-8888-4888-8888-888888888888'), EDITOR, CHAPTER, { ...GRAMMER, text: 'alot' },
    );
    await repo.add(next, PROJECT, 1);
    expect(await ignoredBy(EDITOR)).toEqual([[CHAPTER.value, 'alot']]);
  });

  it('refuses a user who is not a member', async () => {
    const read = await list.execute(OUTSIDER, PROJECT);
    const written = await add.execute(OUTSIDER, DOCUMENT, GRAMMER);
    expect(read).toEqual({ success: false, error: expect.any(PermissionDeniedError) });
    expect(written).toEqual({ success: false, error: expect.any(PermissionDeniedError) });
  });

  it('refuses a document that does not exist', async () => {
    const unknown = FileNodeId.create('99999999-9999-4999-8999-999999999999');
    expect(await add.execute(EDITOR, unknown, GRAMMER)).toEqual({
      success: false,
      error: expect.any(PermissionDeniedError),
    });
  });

  it.each([
    ['no rule', { rule: '' }],
    ['a long rule', { rule: 'x'.repeat(101) }],
    ['long flagged words', { text: 'x'.repeat(2001) }],
    ['long words before', { before: 'x'.repeat(101) }],
    ['long words after', { after: 'x'.repeat(101) }],
  ])('refuses %s', async (_what, change) => {
    await expect(add.execute(EDITOR, DOCUMENT, { ...GRAMMER, ...change })).rejects.toThrow(ValidationError);
    expect(await ignoredBy(EDITOR)).toEqual([]);
  });

  it('accepts text of exactly the limits, and flagged white space', async () => {
    const full = { rule: 'x'.repeat(100), text: 'x'.repeat(2000), before: 'x'.repeat(100), after: 'x'.repeat(100) };
    expect(await add.execute(EDITOR, DOCUMENT, full)).toMatchObject({ success: true });
    expect(await add.execute(EDITOR, DOCUMENT, { ...GRAMMER, text: '' })).toMatchObject({ success: true });
  });
});
