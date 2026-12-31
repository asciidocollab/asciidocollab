import type { ProjectId } from '../../value-objects/ids/project-id';
import type { Result } from '../../types/result';
import type { CollaborativeReadError } from './collaborative-document-service';

/**
 * A text as it is now: `known` when it is still the one the caller has, else the text with the token that names it.
 * `unreadable` when what is stored of it can not be read or is no text, with a token when it stays so while the file is
 * the same; `none` when there is no such document.
 */
export type CurrentText =
  | { readonly kind: 'known' }
  | { readonly kind: 'text'; readonly token: string; readonly content: string }
  | { readonly kind: 'unreadable'; readonly token?: string }
  | { readonly kind: 'none' };

/** Reads many live texts with one question, and only those that are not the ones the caller has. */
export interface CollaborativeTextReader {
  /**
   * Reads texts as every reader of the live document sees them now, whether or not somebody has it open.
   *
   * @param projectId - The project the documents are in.
   * @param asked - The ids of their collaborative states, each with the token of the text the caller has, or null.
   * @returns What there is of each, by the same ids, all of them; or "unavailable", and never an older text instead.
   */
  readTexts(projectId: ProjectId, asked: ReadonlyMap<string, string | null>): Promise<Result<ReadonlyMap<string, CurrentText>, CollaborativeReadError>>;
}
