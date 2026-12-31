import { withUnixLineEndings } from '@asciidocollab/asciidoc-core';
import type { FileNode } from '../../entities/file-node';
import type { DocumentRepository } from '../../ports/file-tree/document.repository';
import type { CollaborativeReadError } from '../../ports/storage/collaborative-document-service';
import type { CollaborativeTextReader, CurrentText } from '../../ports/storage/collaborative-text-reader';
import type { ProjectFileStore } from '../../ports/storage/project-file-store';
import type { Clock } from '../../ports/time/clock';
import { tokenOfReadText, tokenOfStamps } from '../../text/text-token';
import type { Result } from '../../types/result';
import { fitsEditableTextSize, isBinaryFormatPath, projectFileKind } from '../../value-objects/files/project-file-kind';
import type { ProjectId } from '../../value-objects/ids/project-id';

/** A file whose text is wanted, with the token of the text the caller has of it, or null. */
export interface WantedText {
  /** The file. */
  readonly file: FileNode;
  /** What the caller has. */
  readonly have: string | null;
}

/** What it takes to read them. */
export interface ProjectTextsDependencies {
  /** Tells which files people edit together. */
  readonly documents: Pick<DocumentRepository, 'findByFileNodeIds'>;
  /** Has the texts of these. */
  readonly liveTexts: CollaborativeTextReader;
  /** Has all others. */
  readonly fileStore: Pick<ProjectFileStore, 'read' | 'stamp'>;
  /** For how old a file is. */
  readonly clock: Clock;
}

/** Reads the texts of many files of a project as they are now, and only those that are not the ones the caller has. */
export class ProjectTexts {
  /** @param dependencies - Where the texts are. */
  constructor(private readonly dependencies: ProjectTextsDependencies) {}

  /**
   * Reads some texts, with `\n` line endings. The caller has made sure that they may be read.
   *
   * @param projectId - The project the files are in.
   * @param wanted - The files, each at most once.
   * @returns What there is of each by the id of the file; or "unavailable", and never an older text instead.
   * @throws {Error} Only on a storage failure.
   */
  async read(projectId: ProjectId, wanted: readonly WantedText[]): Promise<Result<ReadonlyMap<string, CurrentText>, CollaborativeReadError>> {
    const texts = new Map<string, CurrentText>();
    if (wanted.length === 0) return { success: true, value: texts };
    const documents = await this.dependencies.documents.findByFileNodeIds(wanted.map(({ file }) => file.id));
    const states = new Map(documents.map(({ fileNodeId, yjsStateId }) => [fileNodeId.value, yjsStateId.value]));
    const live = new Map<string, string | null>();
    for (const { file, have } of wanted) {
      const state = states.get(file.id.value);
      if (state !== undefined) live.set(state, have);
    }
    if (live.size > 0) {
      const read = await this.dependencies.liveTexts.readTexts(projectId, live);
      if (!read.success) return read;
      for (const [fileId, state] of states) texts.set(fileId, read.value.get(state) ?? { kind: 'none' });
    }
    for (const { file, have } of wanted) {
      if (!states.has(file.id.value)) texts.set(file.id.value, await this.readStored(projectId, file, have));
    }
    return { success: true, value: texts };
  }

  /** Reads a file nobody edits together with others. */
  private async readStored(projectId: ProjectId, { path }: FileNode, have: string | null): Promise<CurrentText> {
    const { fileStore, clock } = this.dependencies;
    const look = async () => {
      const now = clock.now().getTime();
      const stamp = await fileStore.stamp(projectId, path);
      return { stamp, token: tokenOfStamps([stamp], now, path.value) };
    };
    const { stamp, token: before } = await look();
    if (stamp === null) return { kind: 'none' };
    if (before !== null && before === have) return { kind: 'known' };
    // A film is not read to find out that it is none.
    if (isBinaryFormatPath(path.value) || !fitsEditableTextSize(path.value, stamp.size)) return { kind: 'unreadable', token: tokenOfReadText(before, before) };
    const bytes = await fileStore.read(projectId, path);
    if (bytes === null) return { kind: 'none' };
    const { token: after } = await look();
    const token = tokenOfReadText(before, after);
    return projectFileKind(path.value, bytes) === 'asset' ? { kind: 'unreadable', token } : { kind: 'text', token, content: withUnixLineEndings(bytes.toString('utf8')) };
  }
}
