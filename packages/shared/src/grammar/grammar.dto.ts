/**
 * @file Wire DTOs for the grammar feature: accepted terms, and the issues a reader ignored with the few
 * words that identify them, which only that reader receives. The project's grammar settings are
 * not here: they are stored on, and travel with, the project render configuration.
 */
import type { IgnoredIssue } from './grammar-config';

/** A single stored project-dictionary term as returned by the API. */
export interface DictionaryTermDto {
  /** The term's id. */
  id: string;
  /** The accepted word or acronym. */
  term: string;
  /** The user who added the term. */
  createdByUserId: string;
  /** When it was added (ISO 8601). */
  createdAt: string;
}

/**
 * Response of `GET …/dictionary`: every accepted term record for the project. The client maps these to
 * plain strings for the linter's `importWords` hydration, and uses the ids for management (removal).
 */
export interface DictionaryListDto {
  /** All accepted term records for the project. */
  terms: DictionaryTermDto[];
}

/** An ignored issue together with the file it was found in. */
export interface IgnoredIssueDto extends IgnoredIssue {
  /** The file node the issue was ignored in. */
  documentId: string;
}

/** Response of `GET …/ignored-issues`: everything the caller ignored in the project's files. */
export interface IgnoredIssueListDto {
  /** The caller's ignored issues. */
  issues: IgnoredIssueDto[];
}
