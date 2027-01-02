/**
 * Which files of a project have something to review. Comments and tasks come from one list, suggested
 * changes from another, so the question is asked here once for everybody who goes from file to file.
 */
import type { SuggestionDto } from '@asciidocollab/shared';
import type { FileTreeNode } from '@/components/file-tree/types';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { listProjectReviewItems } from '@/lib/api/review';
import { reviewQueueApi } from '@/lib/api/review-queue';
import { matchesReviewFilter, wantsDiscussion, wantsSuggestions, type ReviewFilter } from './review-filter';

/** The largest page the review queue gives. */
const PAGE_SIZE = 100;

/** Suggestions about a whole file; they have no place in a document's text to go to. */
const WHOLE_FILE_OPERATIONS: ReadonlySet<SuggestionDto['op']> = new Set(['CREATE_FILE', 'ADD_BINARY', 'REPLACE_BINARY']);

async function filesWithDiscussion(projectId: string, filter: ReviewFilter, userId: string): Promise<string[]> {
  const items = await listProjectReviewItems(projectId);
  // The list holds replies too, which say nothing about the kind of what they answer.
  return items.flatMap((item) => (item.parentId === undefined && matchesReviewFilter(item, filter, userId) ? item.fileNodeId ?? [] : []));
}

async function filesWithSuggestions(projectId: string, decidedIds: ReadonlySet<string>): Promise<string[]> {
  const files: string[] = [];
  let cursor: string | null = null;
  do {
    const page = await reviewQueueApi.queue(projectId, { cursor, limit: PAGE_SIZE });
    for (const entry of page.entries) {
      if (entry.kind !== 'suggestion' || WHOLE_FILE_OPERATIONS.has(entry.suggestion.op) || decidedIds.has(entry.suggestion.id)) continue;
      if (entry.suggestion.fileId !== null) files.push(entry.suggestion.fileId);
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return files;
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

/** A file with something to review. */
export interface FileToReview {
  /** Its id in the project's tree. */
  id: string;
  /** Its name, without the folders. */
  name: string;
  /** Where it is in the project. */
  path: string;
}

function filesOf(node: FileTreeNode): FileToReview[] {
  return node.type === 'file' ? [{ id: node.id, name: node.name, path: node.path }] : node.children.flatMap(filesOf);
}

/** Where to look for the next file, and for what. */
export interface FileSearch {
  /** The project to look in. */
  projectId: string;
  /** The file to go on from, which is never the answer. */
  fileId: string;
  /** 1 for the file after it, -1 for the one before. */
  delta: number;
  /** What the person goes through. */
  filter: ReviewFilter;
  /** That person. */
  userId: string;
  /** Suggestions that do not count, as they are being decided; the server may still list them. */
  decidedIds: ReadonlySet<string>;
}

/**
 * Finds the file before or after another that has something the person goes through. The paths come from the
 * server too, as the page may not know all of them yet.
 *
 * @param search - Where to look, and for what.
 * @returns The file, or null when no other has any.
 * @throws {Error} When a list could not be read: half an answer would skip files unnoticed.
 */
export async function nextFileToReview({ projectId, fileId, delta, filter, userId, decidedIds }: FileSearch): Promise<FileToReview | null> {
  const [tree, discussed, suggested] = await Promise.all([
    fetchProjectFileTree(projectId),
    wantsDiscussion(filter) ? filesWithDiscussion(projectId, filter, userId) : [],
    wantsSuggestions(filter) ? filesWithSuggestions(projectId, decidedIds) : [],
  ]);
  const files = filesOf(tree);
  const ids = new Set([...discussed, ...suggested]);
  const here = files.find(({ id }) => id === fileId);
  return neighbourFile(files.filter(({ id }) => ids.has(id)), here?.path ?? '', delta);
}
