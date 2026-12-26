'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { filesWithReviewItems, neighbourFile } from '@/lib/review/files-with-review-items';
import { useFileTreeEvents } from './use-file-tree-events';

/** Inputs of {@link useReviewWalk}. */
export interface ReviewWalkOptions {
  /** The project walked through. */
  projectId: string;
  /** The open file, or null while there is none. */
  fileId: string | null;
  /** The shared document in the editor, or null while the open file has none yet. */
  documentId: string | null;
  /** The ids of the document's comments and suggestions, in document order. */
  threadIds: readonly string[];
  /** Whether each of them is known to be in the text or lost from it; until then their order is not final. */
  settled: boolean;
  /** The one selected now, or null. */
  activeThreadId: string | null;
  /**
   * Selects one in the open document.
   *
   * @param id - The comment or suggestion to select.
   */
  onFocus: (id: string) => void;
  /**
   * Finds where a file is.
   *
   * @param fileId - The file to look up.
   * @returns Its path, or null when it is not in the project's tree.
   */
  pathOf: (fileId: string) => string | null;
  /**
   * Opens another file.
   *
   * @param path - Where it is in the project.
   */
  onOpenFile: (path: string) => void;
}

/** A walk through all comments and suggestions of a project. */
export interface ReviewWalk {
  /**
   * Goes on from the selected one: to the next in the file, then into the next file that has any.
   *
   * @param delta - 1 for the next one, -1 for the previous one.
   */
  step: (delta: number) => void;
  /** False once a step found nothing in the whole project, until something may have been added. */
  canStep: boolean;
  /** Whether the last step could not find out which other files have comments. */
  failed: boolean;
  /** Takes the failure away. */
  dismissFailure: () => void;
}

/** A step into another file, waiting for its document. */
interface Arrival {
  fileId: string;
  /** The document the step left, which the page still shows for a moment after the file changed. */
  from: string | null;
  delta: number;
  /** Whether the step's own button had the focus; the toolbar it is in is replaced with the editor. */
  refocus: boolean;
}

/** Finds the button of a step in the toolbar; its copy for measuring is inert. */
function stepButton(delta: number): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-review-step="${delta}"]:not([inert] *)`);
}

/**
 * Walks through the comments and suggestions of the whole project, file by file in path order. Only the
 * open file's are known here, so a step past its last or first one asks the server which files have any.
 *
 * @param options - The open file and its comments, and how to select one and open a file.
 * @returns The step and what is known of it.
 */
export function useReviewWalk({
  projectId, fileId, documentId, threadIds, settled, activeThreadId, onFocus, pathOf, onOpenFile,
}: ReviewWalkOptions): ReviewWalk {
  const [nothing, setNothing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  // Counts the searches, so the answer to one the person has moved on from opens no file.
  const latest = useRef(0);

  useEffect(() => {
    latest.current += 1;
    setNothing(false);
    setArrival((waiting) => (waiting === null || waiting.fileId === fileId ? waiting : null));
    return () => {
      latest.current += 1;
    };
  }, [projectId, fileId]);
  useFileTreeEvents(projectId, { onReviewItemsChanged: () => setNothing(false) });

  // The order within a file is only known once its document is open, so the step ends here.
  useEffect(() => {
    if (arrival === null || arrival.fileId !== fileId || documentId === null || documentId === arrival.from) return;
    const target = arrival.delta > 0 ? threadIds.at(0) : threadIds.at(-1);
    if (target === undefined || !settled) return;
    setArrival(null);
    onFocus(target);
    if (arrival.refocus && document.activeElement === document.body) stepButton(arrival.delta)?.focus();
  }, [arrival, fileId, documentId, threadIds, settled, onFocus]);

  const leaveFile = useCallback(async (delta: number) => {
    const search = ++latest.current;
    const here = fileId === null ? null : pathOf(fileId);
    const refocus = document.activeElement !== null && document.activeElement === stepButton(delta);
    const startOver = delta > 0 ? threadIds.at(0) : threadIds.at(-1);
    try {
      const files = await filesWithReviewItems(projectId);
      if (search !== latest.current) return;
      const next = neighbourFile(files.flatMap((id) => {
        const path = id === fileId ? null : pathOf(id);
        return path === null ? [] : [{ id, path }];
      }), here ?? '', delta);
      if (next !== null) {
        setArrival({ fileId: next.id, from: documentId, delta, refocus });
        onOpenFile(next.path);
      } else if (startOver === undefined) setNothing(true);
      else onFocus(startOver);
    } catch {
      if (search === latest.current) setFailed(true);
    }
  }, [projectId, fileId, documentId, threadIds, pathOf, onFocus, onOpenFile]);

  const step = useCallback((delta: number) => {
    setFailed(false);
    const current = activeThreadId === null ? -1 : threadIds.indexOf(activeThreadId);
    const first = delta > 0 ? 0 : threadIds.length - 1;
    const target = threadIds.at(0) === undefined ? undefined : threadIds[current === -1 ? first : current + delta];
    if (target === undefined) void leaveFile(delta);
    else onFocus(target);
  }, [threadIds, activeThreadId, leaveFile, onFocus]);

  const dismissFailure = useCallback(() => setFailed(false), []);
  return { step, canStep: !nothing || threadIds.length > 0, failed, dismissFailure };
}
