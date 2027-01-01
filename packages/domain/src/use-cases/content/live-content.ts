import { ProjectId } from '../../value-objects/ids/project-id';
import { FileNode } from '../../entities/file-node';
import { Document } from '../../entities/document';
import { DocumentRepository } from '../../ports/file-tree/document.repository';
import { ProjectFileStore } from '../../ports/storage/project-file-store';
import type { CollaborativeTextReader } from '../../ports/storage/collaborative-text-reader';
import { Logger } from '../../ports/observability/logger';
import { editableText } from '../../text/file-text';

/** A document file's resolved content plus the collaborative document it came from (if any). */
export interface ResolvedFileContent {
  /**
   * The file's current text — live Yjs content for an open file, else the file store projection. Its
   * line breaks are `\n` whatever the file has, and a byte order mark is left out, so that offsets mean the same as in the
   * editor.
   */
  content: string;
  /** The same text as the file holds it, to restore its form when the file is written. */
  original: string;
  /** The collaborative document for this file when it has a live room, else null. */
  document: Document | null;
}

/** Dependencies for resolving a file's current content, with optional live-read support. */
export interface LiveContentDeps {
  /** Reads the persisted (projection) content. Always required. */
  fileStore: ProjectFileStore;
  /** Optional: resolves the files' collaborative documents. Needed to detect open files. */
  documentRepo?: Pick<DocumentRepository, 'findByFileNodeIds'>;
  /** Optional: reads the live Yjs content of open files (the editor's source of truth). */
  collaborativeContentReader?: CollaborativeTextReader;
  /** Optional logger for live-read fallbacks. */
  logger?: Logger;
}

/** A file of a project with its content. */
export interface ScannedFile extends ResolvedFileContent {
  /** The file's node in the project tree. */
  readonly node: FileNode;
}

/**
 * Reads the CURRENT content of document files for a server-side scan (find-usages, symbol-rename), asking once for all.
 *
 * For a file that is open in a live collaborative room (has a {@link Document}) with a reader
 * available, this returns the LIVE Yjs text — exactly what the editor shows — so a symbol the user
 * just typed but has not yet saved is visible to the scan. Otherwise (no reader, or a file never
 * opened collaboratively) it returns the file store projection. A live read that errors falls back
 * to the file store with a warning rather than dropping the file from the scan.
 *
 * @param deps - The file store and optional live-read dependencies.
 * @param projectId - The project that owns the files.
 * @param nodes - The document file nodes to read.
 * @returns Those that have any content, in the same order.
 */
export async function resolveFileContents(deps: LiveContentDeps, projectId: ProjectId, nodes: readonly FileNode[]): Promise<ScannedFile[]> {
  const found = await deps.documentRepo?.findByFileNodeIds(nodes.map(({ id }) => id));
  const documents = new Map(found?.map((document) => [document.fileNodeId.value, document]));
  const states = new Map([...documents.values()].map(({ yjsStateId }) => [yjsStateId.value, null]));
  const live = states.size === 0 ? undefined : await deps.collaborativeContentReader?.readTexts(projectId, states);
  if (live?.success === false) deps.logger?.warn('Live content read failed; falling back to file store', { error: live.error.message });
  const files: ScannedFile[] = [];
  for (const node of nodes) {
    const document = documents.get(node.id.value) ?? null;
    const text = live?.success === true && document !== null ? live.value.get(document.yjsStateId.value) : undefined;
    const stored = text?.kind === 'text' ? null : await deps.fileStore.read(projectId, node.path);
    const original = text?.kind === 'text' ? text.content : stored?.toString('utf8');
    if (original !== undefined) files.push({ node, content: editableText(original), original, document });
  }
  return files;
}
