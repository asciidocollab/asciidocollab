/**
 * Which files of a project have something to review. Comments and tasks come from one list, suggested
 * changes from another, so the question is asked here once for everybody who goes from file to file.
 */
import type { SuggestionDto } from '@asciidocollab/shared';
import { listProjectReviewItems } from '@/lib/api/review';
import { reviewQueueApi } from '@/lib/api/review-queue';

/** The largest page the review queue gives. */
const PAGE_SIZE = 100;

/** Suggestions about a whole file; they have no place in a document's text to go to. */
const WHOLE_FILE_OPERATIONS: ReadonlySet<SuggestionDto['op']> = new Set(['CREATE_FILE', 'ADD_BINARY', 'REPLACE_BINARY']);

async function filesWithSuggestions(projectId: string): Promise<string[]> {
  const files: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await reviewQueueApi.queue(projectId, { cursor, limit: PAGE_SIZE });
    for (const entry of page.entries) {
      if (entry.kind !== 'suggestion' || WHOLE_FILE_OPERATIONS.has(entry.suggestion.op)) continue;
      if (entry.suggestion.fileId !== null) files.push(entry.suggestion.fileId);
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return files;
}

/**
 * Finds the files with a comment, a task or a suggested change in their text, resolved ones included.
 *
 * @param projectId - The project to look in.
 * @returns The ids of the files, each once, in no particular order.
 * @throws {Error} When either list could not be read: half an answer would skip files unnoticed.
 */
export async function filesWithReviewItems(projectId: string): Promise<string[]> {
  const [items, suggested] = await Promise.all([listProjectReviewItems(projectId), filesWithSuggestions(projectId)]);
  return [...new Set([...items.flatMap(({ fileNodeId }) => fileNodeId ?? []), ...suggested])];
}

/**
 * Picks the file a walk through the project goes to next, by path, starting again at the other end.
 *
 * @param files - The files to go through, with their paths.
 * @param from - The path of the file the walk is in, which is never the answer.
 * @param delta - 1 for the file after it, -1 for the one before.
 * @returns The next file, or null when there is no other.
 */
export function neighbourFile<T extends { path: string }>(files: readonly T[], from: string, delta: number): T | null {
  const others = files.filter(({ path }) => path !== from).toSorted((a, b) => (a.path < b.path ? -1 : 1));
  if (delta > 0) return others.find(({ path }) => path > from) ?? others.at(0) ?? null;
  return others.findLast(({ path }) => path < from) ?? others.at(-1) ?? null;
}
