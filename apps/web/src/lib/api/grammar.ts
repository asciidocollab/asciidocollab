/**
 * Grammar API client: the project dictionary, and the issues the signed-in user ignored. An ignored issue
 * carries the flagged words and a few around them; nothing else of a document is sent.
 */
import { apiRequest } from '@/lib/api/transport';
import type {
  DictionaryListDto,
  DictionaryTermDto,
  IgnoredIssue,
  IgnoredIssueListDto,
} from '@asciidocollab/shared';

export const grammarApi = {
  /** Fetch every accepted term for a project (for `importWords` on editor load). */
  async listDictionary(projectId: string): Promise<{ /** The project's dictionary. */ data: DictionaryListDto }> {
    return apiRequest(`/api/projects/${projectId}/dictionary`);
  },

  /** Add a term to the project dictionary (editor/owner only; idempotent on a case-insensitive dup). */
  async addDictionaryTerm(
    projectId: string,
    term: string,
  ): Promise<{ /** The stored term. */ data: DictionaryTermDto }> {
    return apiRequest(`/api/projects/${projectId}/dictionary`, {
      method: 'POST',
      body: JSON.stringify({ term }),
    });
  },

  /** Remove a term from the project dictionary by id (editor/owner only). */
  async removeDictionaryTerm(projectId: string, termId: string): Promise<void> {
    await apiRequest(`/api/projects/${projectId}/dictionary/${termId}`, { method: 'DELETE' });
  },

  /** Fetch the issues the caller ignored in every file of a project. */
  async listIgnoredIssues(projectId: string): Promise<{ /** The caller's ignored issues. */ data: IgnoredIssueListDto }> {
    return apiRequest(`/api/projects/${projectId}/ignored-issues`);
  },

  /** Ignore one issue in a document for the caller; ignoring it again changes nothing. */
  async addIgnoredIssue(documentId: string, { rule, text, before, after }: IgnoredIssue): Promise<void> {
    await apiRequest(`/api/documents/${documentId}/ignored-issues`, {
      method: 'POST',
      body: JSON.stringify({ rule, text, before, after }),
    });
  },
};
