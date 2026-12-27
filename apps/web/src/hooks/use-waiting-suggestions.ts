'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { SuggestionDto } from '@asciidocollab/shared';
import { reviewQueueApi } from '@/lib/api/review-queue';

/** The most entries read for one decision; a project with more is decided file by file. */
export const WAITING_SUGGESTIONS_MAX = 1000;

/** The largest page the server gives. */
const PAGE_SIZE = 100;

/** What is known of the suggestions waiting in a file or a project. */
export type WaitingSuggestions =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'too-many'; total: number }
  | { kind: 'ready'; suggestions: readonly SuggestionDto[] };

/**
 * Reads every suggestion waiting for a decision, all pages of it, once. The list does not follow later
 * changes: it is what a person reads before deciding on all of it, and must not move meanwhile.
 *
 * @param projectId - Whose suggestions are read.
 * @param fileId - The file to keep to, or null for the whole project.
 * @returns The complete list or why there is none, and what reads it again.
 */
export function useWaitingSuggestions(projectId: string, fileId: string | null): { waiting: WaitingSuggestions; reload: () => void } {
  const [waiting, setWaiting] = useState<WaitingSuggestions>({ kind: 'loading' });
  const latest = useRef(0);

  const load = useCallback(async () => {
    const request = ++latest.current;
    const settle = (next: WaitingSuggestions) => {
      if (request === latest.current) setWaiting(next);
    };
    settle({ kind: 'loading' });
    try {
      const suggestions: SuggestionDto[] = [];
      let cursor: string | null = null;
      do {
        const page = await reviewQueueApi.queue(projectId, { file: fileId ?? undefined, cursor, limit: PAGE_SIZE });
        if (request !== latest.current) return;
        if (page.total > WAITING_SUGGESTIONS_MAX) {
          settle({ kind: 'too-many', total: page.total });
          return;
        }
        suggestions.push(...page.entries.flatMap((entry) => (entry.kind === 'suggestion' ? [entry.suggestion] : [])));
        cursor = page.nextCursor;
      } while (cursor !== null);
      settle({ kind: 'ready', suggestions });
    } catch {
      settle({ kind: 'error' });
    }
  }, [projectId, fileId]);

  useEffect(() => {
    void load();
    return () => {
      latest.current += 1;
    };
  }, [load]);

  const reload = useCallback(() => void load(), [load]);
  return { waiting, reload };
}
