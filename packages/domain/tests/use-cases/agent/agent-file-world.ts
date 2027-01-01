import {
  CreateFileUseCase,
  DeleteFileUseCase,
  FileNode,
  FileNodeId,
  FileNodeType,
  FilePath,
  MoveFileUseCase,
  RenameFileUseCase,
  UploadAssetUseCase,
  UploadValidation,
} from '../../../src';
import type { AgentFileDependencies, ProjectAgentPolicyChange, ProjectId } from '../../../src';
import { InMemorySystemSettingRepository } from '../../ports/admin/in-memory-system-setting.repository';
import { InMemoryStagedAssetRepository, InMemoryStagedAssetStore } from '../../ports/agent/in-memory-staged-asset.repository';
import { FakeMediaTypeSniffer } from '../../ports/content/fake-media-type-sniffer';
import { FakeSvgValidator } from '../../ports/content/fake-svg-validator';
import { NOW, PROJECT, USER, uuid, type ReadWorldSetup } from './agent-read-world';
import { DIRECT_EDITS, editWorld, type EditWorld } from './agent-edit-world';

/** The configured upload limit of the world, in bytes. */
export const UPLOAD_LIMIT = 4096;

/** The root folder of {@link PROJECT}, as the read world seeds it. */
export const PROJECT_ROOT = FileNodeId.create('550e8400-e29b-41d4-a716-446655440101');

/** The edit world with what an agent's file writes touch. */
export interface FileWorld extends EditWorld {
  readonly files: AgentFileDependencies;
  readonly stagedAssets: InMemoryStagedAssetRepository;
  readonly stagedStore: InMemoryStagedAssetStore;
  readonly sniffer: FakeMediaTypeSniffer;
  readonly svgValidator: FakeSvgValidator;
  /**
   * Adds a folder under the project's root.
   *
   * @param name - Its name.
   * @param seq - Seeds its id.
   * @returns Its id.
   */
  folder(name: string, seq: number): Promise<FileNodeId>;
  /**
   * The dependencies of a write during which somebody moves a folder: after the access was checked, before the
   * file is created.
   *
   * @param id - The folder.
   * @param name - Its name at the top of the project from then on.
   * @returns The dependencies.
   */
  movingFolderWhileCharging(id: FileNodeId, name: string): AgentFileDependencies;
  /**
   * The dependencies of a write during which somebody moves the file itself, after the access was checked.
   *
   * @param id - The file.
   * @param path - Where it goes, without a leading slash.
   * @returns The dependencies.
   */
  movingFileWhileCharging(id: FileNodeId, path: string): AgentFileDependencies;
  /**
   * Moves a file, as a person would.
   *
   * @param id - The file.
   * @param path - Where it goes, without a leading slash.
   * @returns Resolves once it is there.
   */
  moveFile(id: FileNodeId, path: string): Promise<void>;
  /**
   * Builds the dependencies of a write in whose last moment something else changes.
   *
   * @param change - Runs after the access was checked for the last time and before the write.
   * @returns The dependencies.
   */
  changingWhileCharging(change: () => Promise<void>): AgentFileDependencies;
  /**
   * Reads what the file store holds at a path of {@link PROJECT}.
   *
   * @param path - Without a leading slash.
   * @returns The bytes, or null.
   */
  stored(path: string): Promise<Buffer | null>;
  /**
   * Finds a node of {@link PROJECT} by its path.
   *
   * @param path - Without a leading slash.
   * @returns The node, or undefined.
   */
  nodeAt(path: string): Promise<FileNode | undefined>;
  /**
   * Changes a project's policy.
   *
   * @param change - The fields to change.
   * @param projectId - Whose policy; the first project's by default.
   * @returns Resolves once stored.
   */
  setPolicy(change: Partial<ProjectAgentPolicyChange>, projectId?: ProjectId): Promise<void>;
}

/**
 * Builds a project with a git repository where agents may create, write and (with approval) delete and move.
 *
 * @param setup - Overrides for the grant, the role, the policy and the git connection.
 * @returns The stores and the dependencies of the agent's file writes.
 */
export async function fileWorld(setup: ReadWorldSetup = {}): Promise<FileWorld> {
  const world = await editWorld({
    ...setup,
    grant: { scopes: ['projects:read', 'files:read', 'files:write', 'files:create', 'files:delete', 'review:write'], ...setup.grant },
  });
  const { members, fileNodes, documents, assets, fileStore, audit } = world;
  const sniffer = new FakeMediaTypeSniffer();
  const svgValidator = new FakeSvgValidator();
  const settings = new InMemorySystemSettingRepository();
  const validation = new UploadValidation({ sniffer, svgValidator, settings, defaultMaxBytes: UPLOAD_LIMIT });
  const stagedAssets = new InMemoryStagedAssetRepository();
  const stagedStore = new InMemoryStagedAssetStore();
  const files: AgentFileDependencies = {
    ...world.direct,
    fileTree: {
      create: new CreateFileUseCase(members, fileNodes, documents, assets, fileStore, audit),
      delete: new DeleteFileUseCase(members, fileNodes, documents, audit, fileStore),
      move: new MoveFileUseCase(members, fileNodes, fileStore, audit),
      rename: new RenameFileUseCase(members, fileNodes, audit, fileStore),
      uploads: new UploadAssetUseCase(members, fileNodes, assets, documents, fileStore, settings, UPLOAD_LIMIT, audit, { sniffer, svgValidator }),
    },
    validation,
    stagedAssets,
    stagedStore,
  };
  const place = async (id: FileNodeId, name: string) =>
    fileNodes.save(new FileNode(id, PROJECT, PROJECT_ROOT, name, FileNodeType.create('folder'), FilePath.create(`/${name}`)));
  let policy: ProjectAgentPolicyChange = { ...DIRECT_EDITS, ...setup.policy };
  const changingWhileCharging: FileWorld['changingWhileCharging'] = (change) => ({
    ...files,
    consumeQuota: {
      charge: (command, write, applied) =>
        files.consumeQuota.charge(
          command,
          async () => {
            await change();
            return write();
          },
          applied,
        ),
    },
  });
  const moveFile: FileWorld['moveFile'] = async (id, path) => {
    const node = await fileNodes.findById(id);
    const to = FilePath.create(`/${path}`);
    if (node === null) throw new Error('no file to move');
    await fileStore.move(PROJECT, node.path, to);
    await fileNodes.save(new FileNode(id, PROJECT, node.parentId, path.split('/').at(-1) ?? '', node.type, to));
  };
  return {
    ...world,
    files,
    stagedAssets,
    stagedStore,
    sniffer,
    svgValidator,
    async folder(name, seq) {
      const id = FileNodeId.create(uuid(seq));
      await place(id, name);
      return id;
    },
    movingFolderWhileCharging: (id, name) => changingWhileCharging(() => place(id, name)),
    movingFileWhileCharging: (id, path) => changingWhileCharging(() => moveFile(id, path)),
    moveFile,
    changingWhileCharging,
    stored: (path) => fileStore.read(PROJECT, FilePath.create(`/${path}`)),
    async nodeAt(path) {
      const nodes = await fileNodes.findByProjectId(PROJECT);
      return nodes.find((node) => node.path.value === `/${path}`);
    },
    async setPolicy(change, projectId = PROJECT) {
      policy = { ...policy, ...change };
      const current = await world.policies.findByProject(projectId);
      if (current === null) throw new Error('no policy');
      await world.policies.save(current.change(policy, { gitConnected: setup.gitConnected ?? true, by: USER, at: NOW }));
    },
  };
}
