'use client';

import { useCallback, useMemo, useState } from 'react';
import type { SuggestionDto } from '@asciidocollab/shared';
import type { DecideAllQuestion } from '@/components/review';
import type { RibbonReview } from '@/components/editor/ribbon/editor-ribbon';
import type { UseReviewItemsResult } from './use-review-items';

/** What the toolbar's Review tab does beyond starting a comment, and the list it asks to look at first. */
export interface ReviewTools {
  /** The steps and the decisions on all suggestions. */
  tools: Omit<RibbonReview, 'onComment' | 'onSuggest'>;
  /** What is asked before many suggestions are decided, or null while nothing is. */
  question: DecideAllQuestion | null;
  /** Closes the question. */
  closeQuestion: () => void;
}

/** Inputs of {@link useReviewTools}. */
export interface ReviewToolsOptions {
  /** The open file, or null while there is none. */
  fileId: string | null;
  /** The document's review threads, or null while they are not known. */
  threads: UseReviewItemsResult['threads'] | null;
  /** Whether a decision is on its way. */
  busy: boolean;
  /** Whether the person may accept and reject. */
  canDecide: boolean;
  /** Whether there may be comments or suggestions to go through. */
  canStep: boolean;
  /**
   * Goes to another comment or suggestion of the project.
   *
   * @param delta - 1 for the next one, -1 for the previous one.
   */
  onStep: (delta: number) => void;
}

/**
 * Prepares the Review tab: the steps through the project's comments, and accepting or rejecting all
 * suggestions of the file or of the project. Each of these shows its list first, so that nobody decides on
 * a suggestion they have not seen: the panel may be closed, and more can arrive at any time.
 *
 * @param options - The open file, its threads and what a press does.
 * @returns What the toolbar needs, and the question to show.
 */
export function useReviewTools({ fileId, threads, busy, canDecide, canStep, onStep }: ReviewToolsOptions): ReviewTools {
  const [question, setQuestion] = useState<DecideAllQuestion | null>(null);
  const suggestions = useMemo<SuggestionDto[] | null>(() => threads && threads.flatMap(({ root }) => root.suggestion ?? []), [threads]);

  const tools = useMemo(() => {
    return {
      canStep,
      onStep,
      decisions: canDecide
        ? {
            acceptable: suggestions && suggestions.filter(({ outcome }) => outcome === 'OPEN').length,
            rejectable: suggestions && suggestions.filter(({ outcome }) => outcome !== 'ACCEPTING').length,
            busy,
            onAcceptFile: () => setQuestion({ verdict: 'accept', fileId }),
            onRejectFile: () => setQuestion({ verdict: 'reject', fileId }),
            onAcceptProject: () => setQuestion({ verdict: 'accept', fileId: null }),
            onRejectProject: () => setQuestion({ verdict: 'reject', fileId: null }),
          }
        : undefined,
    };
  }, [suggestions, canStep, onStep, canDecide, busy, fileId]);

  const closeQuestion = useCallback(() => setQuestion(null), []);
  return { tools, question, closeQuestion };
}
