'use client';

import { useCallback, useMemo, useState } from 'react';
import type { SuggestionDto } from '@asciidocollab/shared';
import type { DecideAllQuestion } from '@/components/review';
import type { RibbonReview } from '@/components/editor/ribbon/editor-ribbon';
import type { UseReviewItemsResult } from './use-review-items';
import type { SuggestionDecisions } from './use-suggestion-accept';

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
  /** The document's review threads. */
  threads: UseReviewItemsResult['threads'];
  /** The project's suggestion actions. */
  decisions: Pick<SuggestionDecisions, 'accept' | 'busy'>;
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
 * suggestions of the file or of the project. Accepting those of the open file happens at once, since
 * they are in view and it can be undone; everything else shows its list first.
 *
 * @param options - The open file, its threads and what a press does.
 * @returns What the toolbar needs, and the question to show.
 */
export function useReviewTools({ fileId, threads, decisions, canDecide, canStep, onStep }: ReviewToolsOptions): ReviewTools {
  const { accept, busy } = decisions;
  const [question, setQuestion] = useState<DecideAllQuestion | null>(null);
  const suggestions = useMemo<SuggestionDto[]>(() => threads.flatMap(({ root }) => root.suggestion ?? []), [threads]);

  const tools = useMemo(() => {
    const acceptable = suggestions.filter(({ outcome }) => outcome === 'OPEN');
    return {
      canStep,
      onStep,
      decisions: canDecide
        ? {
            acceptable: acceptable.length,
            rejectable: suggestions.filter(({ outcome }) => outcome !== 'ACCEPTING').length,
            busy,
            onAcceptFile: () => void accept(acceptable),
            onRejectFile: () => setQuestion({ verdict: 'reject', fileId }),
            onAcceptProject: () => setQuestion({ verdict: 'accept', fileId: null }),
            onRejectProject: () => setQuestion({ verdict: 'reject', fileId: null }),
          }
        : undefined,
    };
  }, [suggestions, canStep, onStep, canDecide, busy, accept, fileId]);

  const closeQuestion = useCallback(() => setQuestion(null), []);
  return { tools, question, closeQuestion };
}
