import { FindReferencesUseCase } from '../../../src/use-cases/content/find-references';
import { RenameSymbolUseCase, type RenameSymbolInput } from '../../../src/use-cases/content/rename-symbol';
import { rewriteReferencesForPathChanges } from '../../../src/use-cases/file-tree/reference-rewrite';
import { InMemoryProjectMemberRepository } from '../../ports/project/in-memory-project-member.repository';
import { InMemoryProjectRepository } from '../../ports/project/in-memory-project.repository';
import { InMemoryFileNodeRepository } from '../../ports/file-tree/in-memory-file-node.repository';
import { InMemoryDocumentRepository } from '../../ports/file-tree/in-memory-document.repository';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';
import { InMemoryCollaborativeContentEditor } from '../../ports/storage/in-memory-collaborative-content-editor';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { editableText } from '../../../src/text/file-text';
import { Project } from '../../../src/entities/project';
import { ProjectMember } from '../../../src/entities/project-member';
import { FileNode } from '../../../src/entities/file-node';
import { Document } from '../../../src/entities/document';
import { ProjectName } from '../../../src/value-objects/project/project-name';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { FileNodeId } from '../../../src/value-objects/ids/file-node-id';
import { DocumentId } from '../../../src/value-objects/ids/document-id';
import { ContentId } from '../../../src/value-objects/ids/content-id';
import { YjsStateId } from '../../../src/value-objects/ids/yjs-state-id';
import { Role } from '../../../src/value-objects/identity/role';
import { FileNodeType } from '../../../src/value-objects/files/file-node-type';
import { FilePath } from '../../../src/value-objects/files/file-path';
import { MimeType } from '../../../src/value-objects/files/mime-type';
import { InMemoryProjectRenderConfigRepository } from '../../ports/project/in-memory-project-render-config.repository';
import { ProjectRenderConfig } from '../../../src/entities/project-render-config';
import { ProjectRenderConfigId } from '../../../src/value-objects/ids/project-render-config-id';

const actorId = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const projectId = ProjectId.create('880e8400-e29b-41d4-a716-446655440004');
const rootId = FileNodeId.create('990e8400-e29b-41d4-a716-446655440005');

/** An id of its own for each file, document and state. */
const idOf = (group: number, index: number): string => `${group}0000000-e29b-41d4-a716-${String(index).padStart(12, '0')}`;

/** A project with these files, the first of which is the main one unless there is none. */
export async function projectWith(files: Record<string, string>, { hasMain = true, opened = [] as string[], logger = { warn: jest.fn() }, options = null as Readonly<Record<string, string>> | null } = {}) {
  const members = new InMemoryProjectMemberRepository();
  const nodes = new InMemoryFileNodeRepository();
  const documents = new InMemoryDocumentRepository();
  const store = new InMemoryProjectFileStore();
  const editor = new InMemoryCollaborativeContentEditor();
  const projects = new InMemoryProjectRepository();
  const audit = new InMemoryAuditLogRepository();
  await members.addMember(new ProjectMember(projectId, actorId, Role.create('editor'), new Date()));
  await nodes.save(new FileNode(rootId, projectId, null, 'Root', FileNodeType.create('folder'), FilePath.create('/')));
  const names = Object.keys(files);
  for (const [index, name] of names.entries()) {
    const id = FileNodeId.create(idOf(1, index));
    await nodes.save(new FileNode(id, projectId, rootId, name, FileNodeType.create('file'), FilePath.create(`/${name}`)));
    await store.write(projectId, FilePath.create(`/${name}`), Buffer.from(files[name]));
    if (!opened.includes(name)) continue;
    const state = YjsStateId.create(idOf(2, index));
    await documents.save(new Document(DocumentId.create(idOf(3, index)), id, ContentId.create(idOf(4, index)), state, MimeType.create('text/asciidoc')));
    editor.texts.set(state.value, files[name]);
  }
  await projects.save(new Project(projectId, ProjectName.create('Book'), 'About it', [], rootId, undefined, undefined, hasMain ? FileNodeId.create(idOf(1, 0)) : null));

  // The attributes the project sets for its documents.
  const configs = new InMemoryProjectRenderConfigRepository();
  if (options !== null) await configs.save(new ProjectRenderConfig(ProjectRenderConfigId.create(idOf(5, 0)), projectId, { attributes: options }));
  const attributesOf = () => new Map(Object.entries(options ?? {}));

  const text = async (name: string) => {
    const live = editor.texts.get(idOf(2, names.indexOf(name)));
    const stored = await store.read(projectId, FilePath.create(`/${name}`));
    return live ?? stored?.toString('utf8') ?? '';
  };
  return {
    editor,
    logger,
    text,
    store,
    /** What was recorded of the renames. */
    audit,
    fileId: (name: string) => idOf(1, names.indexOf(name)),
    rename: (oldName: string, newName: string, more: Partial<RenameSymbolInput> = {}) =>
      new RenameSymbolUseCase(members, nodes, store, audit, logger, documents, editor, editor, projects, configs, attributesOf)
        .execute(actorId, projectId, { symbolKind: 'anchor', oldName, newName, ...more }),
    usages: async (name: string) => {
      const found = await new FindReferencesUseCase(members, nodes, store, documents, editor, logger, projects).execute(actorId, projectId, name, 'anchor');
      return found.success ? found.value.usages.map(({ path, kind, range }) => `${path} ${kind} ${editableText(files[path]).slice(range.from, range.to)}`) : [];
    },
    move: async (from: string, to: string) => {
      const id = FileNodeId.create(idOf(1, names.indexOf(from)));
      await nodes.save(new FileNode(id, projectId, rootId, to.split('/').at(-1) ?? to, FileNodeType.create('file'), FilePath.create(`/${to}`)));
      await store.write(projectId, FilePath.create(`/${to}`), Buffer.from(files[from]));
      const deps = { fileNodeRepo: nodes, fileStore: store, documentRepo: documents, collaborativeContentEditor: editor, collaborativeContentReader: editor, projectRepo: projects, logger };
      return rewriteReferencesForPathChanges(deps, projectId, new Map([[from, to]]));
    },
  };
}
