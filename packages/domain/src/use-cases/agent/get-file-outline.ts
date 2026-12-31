import type { AgentRefusedError } from '../../errors/agent/agent-refused';
import type { CollaborativeDocumentUnavailableError } from '../../errors/content/collaborative-document-unavailable';
import { tokenOfParts } from '../../text/text-token';
import type { Result } from '../../types/result';
import type { FileNodeId } from '../../value-objects/ids/file-node-id';
import type { ProjectId } from '../../value-objects/ids/project-id';
import {
  agentPath,
  authorizeRead,
  notFound,
  projectFile,
  readLiveText,
  settleRead,
  untrusted,
  type AgentReadDependencies,
  type AgentReadRequest,
  type UntrustedText,
} from './agent-read-support';
import { seeTheSame } from './kept-outlines';

/** One section of a file, with the lines it spans. */
export interface OutlineSection {
  /** The section's id as the document has it, or null when it has none, as the title of a document. */
  readonly id: string | null;
  /** Heading level: 0 for the document title, 1 for a chapter, and so on without an end, with every level offset above it counted. */
  readonly level: number;
  /** The heading's title as the document shows it, marked as data. */
  readonly title: UntrustedText;
  /** Line range from the heading to the line before the next heading at the same or a higher level. */
  readonly lines: { readonly from: number; readonly to: number };
}

/** A text file's sections at one version. */
export interface FileOutline {
  /** The file. */
  readonly id: FileNodeId;
  /** Project-relative path. */
  readonly path: string;
  /** The version the outline was taken at. */
  readonly version: number;
  /** The sections, in document order. */
  readonly sections: readonly OutlineSection[];
  /** The paths of included files whose text could not be had, of those the agent may see. */
  readonly unread: readonly string[];
  /** Whether the file can have titles that are not among the sections, as it has too many conditions to follow them all. */
  readonly mayMissTitles: boolean;
  /** Names all of this, and becomes another one with any of it; not the version an edit is made against. */
  readonly token: string;
}

/** Why an outline cannot be given. */
export type GetFileOutlineError = AgentRefusedError | CollaborativeDocumentUnavailableError;

/** Gives an agent a text file's sections, with ids and line ranges, at the file's current version. */
export class GetFileOutlineUseCase {
  /**
   * @param dependencies - The stores and services agent reads use.
   */
  constructor(private readonly dependencies: AgentReadDependencies) {}

  /**
   * Authorizes the path, reads the live text and lists its sections as the files it includes make them.
   *
   * @param request - The grant and request origin.
   * @param projectId - The project named by the request.
   * @param fileNodeId - The file named by the request.
   * @returns The outline; not found for a missing, out-of-grant or binary file; unavailable when collab
   *   cannot answer.
   * @throws {Error} Only on a storage failure.
   */
  async execute(
    request: AgentReadRequest,
    projectId: ProjectId,
    fileNodeId: FileNodeId,
  ): Promise<Result<FileOutline, GetFileOutlineError>> {
    const file = await projectFile(this.dependencies, projectId, fileNodeId);
    if (file === null) {
      const refusal = await authorizeRead(this.dependencies, request, projectId, 'files:read', []);
      return refusal.success ? notFound() : refusal;
    }
    const path = agentPath(file);
    const allowed = await authorizeRead(this.dependencies, request, projectId, 'files:read', [path]);
    if (!allowed.success) return allowed;
    const document = await this.dependencies.documents.findByFileNodeId(file.id);
    if (document === null) return notFound();
    const live = await readLiveText(this.dependencies, projectId, document);
    if (!live.success) return live;
    const { version, text } = live.value;
    const { grant } = allowed.value;
    const outline = await this.dependencies.outlines.outlineOf(grant, file, text);
    if (!outline.success) return outline;

    // Reading the included files took time, in which the agent may have lost its access or a part of it.
    const still = await authorizeRead(this.dependencies, request, projectId, 'files:read', [path]);
    if (!still.success) return still;
    if (!seeTheSame(grant, still.value.grant)) return this.execute(request, projectId, fileNodeId);
    const { included, unread, mayMissTitles } = outline.value;
    this.dependencies.outlines.remember(grant, file, version, outline.value.sections);
    await settleRead(this.dependencies, request, grant, {
      projectId,
      file,
      operation: 'outline',
      details: { fileNodeId: file.id.value, path, ...(included.length === 0 ? {} : { included }) },
    });
    const sections = outline.value.sections.map(({ title, ...section }) => ({ ...section, title: untrusted(title) }));
    const token = tokenOfParts([path, String(version), JSON.stringify([sections, unread, mayMissTitles])]);
    return { success: true, value: { id: file.id, path, version, sections, unread, mayMissTitles, token } };
  }
}
