'use client';

/**
 * The grammar issues the signed-in user ignored in a project. They are loaded once for every file, since
 * a whole-document check also covers the files a document includes, and saved one by one, so two open tabs
 * never overwrite each other.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { grammarApi } from '@/lib/api/grammar';
import { groupBy, type IgnoredIssue, type IgnoredIssueDto } from '@asciidocollab/shared';

/** The user's ignored issues by the id of the file they are in. */
export type IgnoredIssuesByFile = ReadonlyMap<string, readonly IgnoredIssue[]>;

/** What the editor needs to hide ignored issues and to ignore more. */
export interface UseIgnoredIssues {
  /** The ignored issues of each file; empty until loaded. */
  byFile: IgnoredIssuesByFile;
  /** What went wrong last, in words for the reader, or null. */
  problem: string | null;
  /** Puts the last problem away. */
  dismissProblem: () => void;
  /**
   * Hides an issue at once and saves that. If it cannot be saved, the issue is shown again.
   *
   * @param documentId - The file the issue is in.
   * @param issue - What identifies the issue.
   */
  ignore: (documentId: string, issue: IgnoredIssue) => void;
}

const LOAD_PROBLEM = 'The issues you ignored could not be loaded, so they are shown again. Reload the page to hide them.';
const SAVE_PROBLEM = 'The issue could not be ignored, so it is shown again. Try once more in a moment.';

/**
 * Loads and adds to the user's ignored issues.
 *
 * @param projectId - The project that is open.
 * @returns The ignored issues and the way to add one.
 */
export function useIgnoredIssues(projectId: string): UseIgnoredIssues {
  const [issues, setIssues] = useState<readonly IgnoredIssueDto[]>([]);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    setIssues([]);
    setProblem(null);
    let active = true;
    grammarApi
      .listIgnoredIssues(projectId)
      .then((response) => {
        // Read here, so that an answer of another shape counts as a failed load.
        const loaded = [...response.data.issues];
        // An issue ignored while the list was loading is kept.
        if (active) setIssues((added) => [...loaded, ...added]);
      })
      .catch(() => {
        if (active) setProblem(LOAD_PROBLEM);
      });
    return () => {
      active = false;
    };
  }, [projectId]);

  const byFile = useMemo(() => groupBy(issues, (issue) => issue.documentId), [issues]);

  const ignore = useCallback((documentId: string, issue: IgnoredIssue) => {
    const added: IgnoredIssueDto = { documentId, ...issue };
    setIssues((previous) => [...previous, added]);
    setProblem(null);
    grammarApi.addIgnoredIssue(documentId, issue).catch(() => {
      setIssues((previous) => previous.filter((entry) => entry !== added));
      setProblem(SAVE_PROBLEM);
    });
  }, []);

  const dismissProblem = useCallback(() => setProblem(null), []);

  return { byFile, problem, dismissProblem, ignore };
}
