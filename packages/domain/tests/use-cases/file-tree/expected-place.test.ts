import { randomUUID } from 'node:crypto';
import {
  CreateFileUseCase, DeleteFileUseCase, DomainError, FileNode, FileNodeId, FileNodeNotFoundError, FileNodeType, FilePath, MimeType, MoveFileUseCase,
  ProjectId, ProjectMember, RenameFileUseCase, Role, UploadAssetUseCase, UserId, type Result,
} from '../../../src';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { InMemorySystemSettingRepository } from '../../ports/admin/in-memory-system-setting.repository';
import { FakeMediaTypeSniffer } from '../../ports/content/fake-media-type-sniffer';
import { FakeSvgValidator } from '../../ports/content/fake-svg-validator';
import { InMemoryAssetRepository } from '../../ports/file-tree/in-memory-asset.repository';
import { InMemoryDocumentRepository } from '../../ports/file-tree/in-memory-document.repository';
import { InMemoryFileNodeRepository } from '../../ports/file-tree/in-memory-file-node.repository';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';

const USER = UserId.create(randomUUID());
const PROJECT = ProjectId.create(randomUUID());
const FOLDER_TYPE = FileNodeType.create('folder');
const NOTES = FilePath.create('/notes');
const DRAFT = FilePath.create('/notes/draft.adoc');
const OUTSIDE = FilePath.create('/outside.adoc');

/** A tree in which something can happen right before the next node is added or relocated. */
class BusyFileNodes extends InMemoryFileNodeRepository {
  meanwhile: (() => Promise<void>) | undefined;

  override async add(...values: Parameters<InMemoryFileNodeRepository['add']>) {
    await this.happen();
    return super.add(...values);
  }

  override async deleteWithFiles(...values: Parameters<InMemoryFileNodeRepository['deleteWithFiles']>) {
    await this.happen();
    return super.deleteWithFiles(...values);
  }

  override async relocate(...values: Parameters<InMemoryFileNodeRepository['relocate']>) {
    await this.happen();
    return super.relocate(...values);
  }

  /** Runs what happens meanwhile, once. */
  private async happen(): Promise<void> {
    const { meanwhile } = this;
    this.meanwhile = undefined;
    await meanwhile?.();
  }
}

/** A project with `/notes/draft.adoc` and `/outside.adoc`, and what adds and moves files in it. */
async function setUp() {
  const members = new InMemoryProjectMemberRepository();
  const fileNodes = new BusyFileNodes();
  const documents = new InMemoryDocumentRepository();
  const assets = new InMemoryAssetRepository();
  const fileStore = new InMemoryProjectFileStore();
  const audit = new InMemoryAuditLogRepository();
  await members.addMember(new ProjectMember(PROJECT, USER, Role.create('editor')));
  const root = new FileNode(FileNodeId.create(randomUUID()), PROJECT, null, 'Book', FOLDER_TYPE, FilePath.create('/'));
  const notes = new FileNode(FileNodeId.create(randomUUID()), PROJECT, root.id, 'notes', FOLDER_TYPE, NOTES);
  const fileIn = (parent: FileNode, path: FilePath) =>
    new FileNode(FileNodeId.create(randomUUID()), PROJECT, parent.id, path.value.split('/').at(-1) ?? '', FileNodeType.create('file'), path);
  const draft = fileIn(notes, DRAFT);
  const outside = fileIn(root, OUTSIDE);
  for (const node of [root, notes, draft, outside]) await fileNodes.save(node);
  for (const { path } of [draft, outside]) await fileStore.write(PROJECT, path, Buffer.from('text'));

  const rename = new RenameFileUseCase(members, fileNodes, audit, fileStore);
  /** Lets somebody rename the folder after the next change has looked where it is and before the tree holds it. */
  const renameNotesMeanwhile = () => {
    fileNodes.meanwhile = async () => {
      const renamed = await rename.execute(USER, notes.id, 'private', PROJECT);
      if (!renamed.success) throw renamed.error;
    };
  };
  return {
    fileNodes,
    fileStore,
    renameNotesMeanwhile,
    create: (folderPath?: FilePath) =>
      new CreateFileUseCase(members, fileNodes, documents, assets, fileStore, audit)
        .execute(USER, PROJECT, notes.id, 'new.adoc', MimeType.create('text/asciidoc'), Buffer.from('= New'), undefined, folderPath),
    upload: (folderPath?: FilePath) =>
      new UploadAssetUseCase(members, fileNodes, assets, documents, fileStore, new InMemorySystemSettingRepository(), 1000, audit, { sniffer: new FakeMediaTypeSniffer(), svgValidator: new FakeSvgValidator() })
        .execute(USER, PROJECT, notes.id, 'new.adoc', MimeType.create('text/asciidoc'), Buffer.from('= New'), undefined, folderPath),
    move: (folderPath?: FilePath) =>
      new MoveFileUseCase(members, fileNodes, fileStore, audit)
        .execute(USER, PROJECT, outside.id, notes.id, undefined, 'new.adoc', folderPath && { node: OUTSIDE, folder: folderPath }),
    remove: (path?: FilePath) => new DeleteFileUseCase(members, fileNodes, documents, audit, fileStore).execute(USER, draft.id, PROJECT, undefined, path),
    rename: (path?: FilePath) => rename.execute(USER, draft.id, 'new.adoc', PROJECT, undefined, path),
  };
}

type World = Awaited<ReturnType<typeof setUp>>;
type Change = (world: World, isBound: boolean) => Promise<Result<unknown, DomainError>>;

/** Every path there is, in the tree and on disk. */
async function places({ fileNodes, fileStore }: World) {
  const nodes = await fileNodes.findByProjectId(PROJECT);
  const files = nodes.filter(({ type }) => type.value === 'file').map(({ path }) => path.value).toSorted();
  const candidates = ['/notes/new.adoc', '/private/new.adoc', '/outside.adoc', '/notes/draft.adoc', '/private/draft.adoc'].toSorted();
  const stored = await Promise.all(candidates.map(async (path) => (await fileStore.read(PROJECT, FilePath.create(path))) !== null));
  return { files, stored: candidates.filter((_path, index) => stored[index]) };
}

describe.each<[string, Change, readonly string[]]>([
  ['a new file', (world, isBound) => world.create(isBound ? NOTES : undefined), ['/outside.adoc', '/private/draft.adoc', '/private/new.adoc']],
  ['an upload', (world, isBound) => world.upload(isBound ? NOTES : undefined), ['/outside.adoc', '/private/draft.adoc', '/private/new.adoc']],
  ['a move', (world, isBound) => world.move(isBound ? NOTES : undefined), ['/private/draft.adoc', '/private/new.adoc']],
  ['a deletion', (world, isBound) => world.remove(isBound ? DRAFT : undefined), ['/outside.adoc']],
  ['a rename', (world, isBound) => world.rename(isBound ? DRAFT : undefined), ['/outside.adoc', '/private/new.adoc']],
])('%s whose folder is renamed at the last moment', (_what, change, followed) => {
  it('is not made when it was meant for the old path alone', async () => {
    const world = await setUp();
    world.renameNotesMeanwhile();

    const result = await change(world, true);

    expect(result.success ? null : result.error).toBeInstanceOf(FileNodeNotFoundError);
    const untouched = ['/outside.adoc', '/private/draft.adoc'];
    expect(await places(world)).toEqual({ files: untouched, stored: untouched });
  });

  it('follows the folder when it may be anywhere in the project', async () => {
    const world = await setUp();
    world.renameNotesMeanwhile();

    expect(await change(world, false)).toMatchObject({ success: true });

    expect(await places(world)).toEqual({ files: followed, stored: followed });
  });
});

it.each(['a deletion', 'a rename'])('%s is refused for a file that is elsewhere from the start', async (what) => {
  const world = await setUp();
  const change = what === 'a deletion' ? world.remove : world.rename;
  const result = await change(OUTSIDE);
  expect(result.success ? null : result.error).toBeInstanceOf(FileNodeNotFoundError);
  const untouched = ['/notes/draft.adoc', '/outside.adoc'];
  expect(await places(world)).toEqual({ files: untouched, stored: untouched });
});
