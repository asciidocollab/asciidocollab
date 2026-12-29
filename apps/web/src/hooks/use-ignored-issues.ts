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
  /** That the list could not be loaded, in words for the reader, or null. */
  loadProblem: string | null;
  /** That an issue could not be ignored, in words for the reader, or null. */
  saveProblem: string | null;
  /** Puts both problems away. */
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

/** What identifies an ignored issue in the project. */
function keyOf({ documentId, rule, text, before, after }: IgnoredIssueDto): string {
  return JSON.stringify([documentId, rule, text, before, after]);
}

/** Whether two lists hold the same issues, so that a list loaded again need not check anything again. */
function sameIssues(a: readonly IgnoredIssueDto[] | null, b: readonly IgnoredIssueDto[]): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** What is known of one project. */
interface ProjectIssues {
  /** The project. */
  readonly projectId: string;
  /** The list as the server last gave it, or null before that. */
  readonly loaded: readonly IgnoredIssueDto[] | null;
  /** The issues ignored here since the page was opened. */
  readonly added: readonly IgnoredIssueDto[];
}

/**
 * Loads and adds to the user's ignored issues.
 *
 * @param projectId - The project that is open.
 * @param openFileId - The open file. The list is loaded again for each, which brings in what was ignored in
 * another tab and makes up for a load that failed.
 * @returns The ignored issues and the way to add one.
 */
export function useIgnoredIssues(projectId: string, openFileId: string | null): UseIgnoredIssues {
  const [known, setKnown] = useState<ProjectIssues>({ projectId, loaded: null, added: [] });
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const current = known.projectId === projectId ? known : null;

  const dismissProblem = useCallback(() => {
    setLoadFailed(false);
    setSaveFailed(false);
  }, []);

  useEffect(() => {
    setKnown((previous) => (previous.projectId === projectId ? previous : { projectId, loaded: null, added: [] }));
    dismissProblem();
  }, [projectId, dismissProblem]);

  useEffect(() => {
    let active = true;
    grammarApi
      .listIgnoredIssues(projectId)
      .then((response) => {
        // Read here, so that an answer of another shape counts as a failed load.
        const loaded = [...response.data.issues];
        if (!active) return;
        setKnown((previous) => (sameIssues(previous.loaded, loaded) ? previous : { ...previous, loaded }));
        setLoadFailed(false);
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, [projectId, openFileId]);

  const loaded = current?.loaded;
  const added = current?.added;
  const byFile = useMemo(() => {
    const issues = new Map([...(loaded ?? []), ...(added ?? [])].map((issue) => [keyOf(issue), issue]));
    return groupBy(issues.values(), (issue) => issue.documentId);
  }, [loaded, added]);

  const ignore = useCallback((documentId: string, issue: IgnoredIssue) => {
    const entry: IgnoredIssueDto = { documentId, ...issue };
    setKnown((previous) => ({ ...previous, added: [...previous.added, entry] }));
    dismissProblem();
    grammarApi.addIgnoredIssue(documentId, issue).catch(() => {
      setKnown((previous) => ({ ...previous, added: previous.added.filter((other) => other !== entry) }));
      setSaveFailed(true);
    });
  }, [dismissProblem]);

  // A list that was loaded before is still in use when loading it again fails, so there is nothing to say.
  const loadProblem = loadFailed && !loaded ? LOAD_PROBLEM : null;
  return { byFile, loadProblem, saveProblem: saveFailed ? SAVE_PROBLEM : null, dismissProblem, ignore };
}
