'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { SelectedThread } from '@/components/review/view-state';
import { nextFileToReview, type FileToReview } from '@/lib/review/files-with-review-items';
import type { ReviewFilter } from '@/lib/review/review-filter';
import { hasUnsentText, watchUnsentText } from '@/lib/review/unsent-text';
import { useFileTreeEvents } from './use-file-tree-events';
import type { ReviewThreadsStatus } from './use-review-items';

/** Inputs of {@link useReviewWalk}. */
export interface ReviewWalkOptions {
  /** The project walked through. */
  projectId: string;
  /** The open file, or null while there is none. */
  fileId: string | null;
  /** The shared document in the editor, or null while the open file has none yet. */
  documentId: string | null;
  /** What the person goes through; the steps pass over the rest. */
  filter: ReviewFilter;
  /** That person. */
  userId: string;
  /** The ids of all the document's comments and suggestions, in document order. */
  allThreadIds: readonly string[];
  /** Those of them a step stops at, in the same order: they pass the filter and are not being decided. */
  threadIds: readonly string[];
  /** The suggestions of the project that are being decided or gone, which no step stops at. */
  decidedIds: ReadonlySet<string>;
  /** Whether they are all known, each with its place in the text; until then their order is not final. */
  status: ReviewThreadsStatus;
  /** The one selected now, or null; a new object for each selection. */
  selected: SelectedThread | null;
  /** The passage someone is about to answer in a form, or null; a new object for each. */
  passage: object | null;
  /** Whether the selected one has a place in the text now; without one it is listed last. */
  activePlaced: boolean;
  /**
   * Selects one in the open document.
   *
   * @param id - The comment or suggestion to select.
   */
  onFocus: (id: string) => void;
  /** Reads the document's comments again after that failed. */
  onReload: () => void;
  /**
   * Opens another file.
   *
   * @param file - The file to open; the page's own file list may not have it yet.
   */
  onOpenFile: (file: FileToReview) => void;
}

/**
 * Why a step went nowhere: the comments could not be read, or something written but not sent would be
 * lost with the file.
 */
export type ReviewWalkProblem = 'unreadable' | 'unsent';

/** A walk through all comments and suggestions of a project. */
export interface ReviewWalk {
  /**
   * Goes on from the selected one: to the next in the file, then into the next file that has any. Keeps its
   * identity, so typing does not render the toolbar again.
   *
   * @param delta - 1 for the next one, -1 for the previous one.
   */
  step: (delta: number) => void;
  /** False once a step found nothing in the whole project, until something may have been added. */
  canStep: boolean;
  /** Why the last step went nowhere, or null. */
  problem: ReviewWalkProblem | null;
  /** Takes the problem away. */
  dismissProblem: () => void;
}

/** A step that waits for a document's comments. */
interface PendingStep {
  delta: number;
  /** The file whose comments it waits for. */
  fileId: string | null;
  /** For a step into another file, what it left; null for a step in a file that was still loading. */
  entering: {
    /** The document it left, which the page still shows for a moment after the file changed. */
    from: string | null;
    /** Whether the step's own button had the focus; the toolbar it is in is replaced with the editor. */
    refocus: boolean;
  } | null;
  /** The files it found empty on its way, each with the count of news at that time. */
  passed: ReadonlyMap<string | null, number>;
}

const NONE_PASSED: PendingStep['passed'] = new Map();

/**
 * Finds what a step is started with: its button in the toolbar, or in the panel where the file has no such toolbar, or
 * else the menu it moved to. The toolbar's copy for measuring is inert.
 */
function stepButton(delta: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-review-step="${delta}"]:not([inert] *)`)
    ?? document.querySelector<HTMLElement>('[data-item="more-tools"] button:not([inert] *)');
}

/** The first one a step reaches when it comes from outside the list. */
function firstOf(threadIds: readonly string[], delta: number): string | undefined {
  return delta > 0 ? threadIds.at(0) : threadIds.at(-1);
}

/**
 * Walks through the comments and suggestions of the whole project, file by file in path order. Only the
 * open file's are known here, so a step past its last or first one asks the server for the next file.
 *
 * @param options - The open file and its comments, and how to select one and open a file.
 * @returns The step and what is known of it.
 */
export function useReviewWalk(options: ReviewWalkOptions): ReviewWalk {
  const { projectId, fileId, documentId, filter, allThreadIds, threadIds, decidedIds, status, selected, passage, activePlaced, onFocus } = options;
  const activeThreadId = selected?.id ?? null;
  const [nothing, setNothing] = useState(false);
  const [problem, setProblem] = useState<ReviewWalkProblem | null>(null);
  const [pending, setPending] = useState<PendingStep | null>(null);
  // What a step reads when it runs, so that it need not change with every edit that moves a comment.
  const now = useRef(options);
  useLayoutEffect(() => {
    now.current = options;
  });
  // What stood before and after the selected one, to go on from there once it was decided and left the list, perhaps
  // with others. All count, as it may be one the filter hides. Accepting takes its passage out of the text first, which
  // moves it to the end of the list before it leaves, so the place of one that had a passage is not taken anew then.
  const lastPlace = useRef<{ id: string; placed: boolean; before: readonly string[]; after: readonly string[] } | null>(null);
  useEffect(() => {
    if (activeThreadId === null || (lastPlace.current?.id === activeThreadId && lastPlace.current.placed && !activePlaced)) return;
    const index = allThreadIds.indexOf(activeThreadId);
    if (index === -1) return;
    lastPlace.current = { id: activeThreadId, placed: activePlaced, before: allThreadIds.slice(0, index), after: allThreadIds.slice(index + 1) };
  }, [activeThreadId, activePlaced, allThreadIds]);
  // Counts the searches, so the answer to one the person has moved on from opens no file.
  const latest = useRef(0);

  useEffect(() => {
    latest.current += 1;
    setNothing(false);
    setProblem(null);
    setPending((waiting) => (waiting?.fileId === fileId ? waiting : null));
    return () => {
      latest.current += 1;
    };
  }, [projectId, fileId]);
  // Selecting one, by a step or by hand, or starting to answer a passage ends whatever step still waits.
  useEffect(() => {
    if (selected === null && passage === null) return;
    latest.current += 1;
    setPending(null);
  }, [selected, passage]);
  // Another filter asks another question.
  useEffect(() => {
    latest.current += 1;
    setNothing(false);
    setProblem(null);
    setPending(null);
  }, [filter]);
  useEffect(() => (problem === 'unsent' ? watchUnsentText(() => setProblem(null)) : undefined), [problem]);
  // Whatever was added while the event stream was down is not told afterwards.
  const news = useRef(0);
  const maybeSomething = () => {
    news.current += 1;
    setNothing(false);
  };
  // A decision that failed opens its suggestions again, also those of other files, and no event tells of that.
  useEffect(() => {
    news.current += 1;
    setNothing(false);
  }, [decidedIds]);
  useFileTreeEvents(projectId, { onReviewItemsChanged: maybeSomething, onConnected: maybeSomething });

  const leaveFile = useCallback(async (delta: number, passed: PendingStep['passed'] = NONE_PASSED) => {
    const { projectId: project, fileId: here, documentId: from, filter: wanted, userId } = now.current;
    if (here === null) return;
    const search = ++latest.current;
    const refocus = document.activeElement !== null && document.activeElement === stepButton(delta);
    try {
      let next: FileToReview | null;
      let known: number;
      // What was added during a search may be missing from its answer, so finding nothing then does not count.
      do {
        known = news.current;
        next = await nextFileToReview({ projectId: project, fileId: here, delta, filter: wanted, userId, decidedIds: now.current.decidedIds });
        if (search !== latest.current) return;
        // Back at a file that was empty, with no news since: the server names files that show nothing, so the round ends.
        if (next !== null && passed.get(next.id) === news.current) next = null;
      } while (next === null && known !== news.current);
      if (next === null) {
        const startOver = firstOf(now.current.threadIds, delta);
        if (startOver === undefined) setNothing(true);
        else now.current.onFocus(startOver);
      } else if (hasUnsentText()) setProblem('unsent');
      else {
        setPending({ delta, fileId: next.id, entering: { from, refocus }, passed });
        now.current.onOpenFile(next);
      }
    } catch {
      if (search === latest.current) setProblem('unreadable');
    }
  }, []);

  // The order within a file is only known once its comments are read and placed, so a waiting step ends here.
  useEffect(() => {
    if (pending === null || pending.fileId !== fileId || status === 'loading') return;
    if (pending.entering !== null && documentId === pending.entering.from) return;
    setPending(null);
    if (status === 'failed') {
      setProblem('unreadable');
      return;
    }
    if (pending.entering?.refocus && document.activeElement === document.body) stepButton(pending.delta)?.focus();
    const target = firstOf(threadIds, pending.delta);
    // What the search found here may have been decided since; the step then goes on to the next file.
    if (target === undefined) void leaveFile(pending.delta, new Map(pending.passed).set(fileId, news.current));
    else onFocus(target);
  }, [pending, fileId, documentId, status, threadIds, onFocus, leaveFile]);

  const step = useCallback((delta: number) => {
    const at = now.current;
    latest.current += 1;
    setProblem(null);
    if (at.status !== 'ready') {
      if (at.status === 'failed') at.onReload();
      setPending({ delta, fileId: at.fileId, entering: null, passed: NONE_PASSED });
      return;
    }
    setPending(null);
    let target = firstOf(at.threadIds, delta);
    if (at.selected !== null && lastPlace.current?.id === at.selected.id) {
      const { id: left, before, after } = lastPlace.current;
      // Its place in the list as it is now, which may hold some that were added since.
      const others = at.allThreadIds.filter((id) => id !== left);
      const following = others.findIndex((id) => after.includes(id));
      const place = following === -1 ? others.findLastIndex((id) => before.includes(id)) + 1 : following;
      const counts = (id: string) => at.threadIds.includes(id);
      target = delta > 0 ? others.slice(place).find(counts) : others.slice(0, place).findLast(counts);
    }
    if (target === undefined) void leaveFile(delta);
    else at.onFocus(target);
  }, [leaveFile]);

  const dismissProblem = useCallback(() => setProblem(null), []);
  return { step, canStep: !nothing || threadIds.length > 0, problem, dismissProblem };
}
