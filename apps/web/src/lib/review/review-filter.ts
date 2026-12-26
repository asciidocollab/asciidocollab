/**
 * Which comments, tasks and suggestions a person goes through. The Review tab's steps and the comments panel share
 * one filter, so that the panel lists what the steps stop at.
 */
import type { ReviewItemDto } from '@asciidocollab/shared';

/** The kinds a person can go through; `mine` holds the tasks assigned to that person. */
export type ReviewChoice = 'everything' | 'comments' | 'tasks' | 'mine' | 'suggestions';

/** What a person goes through now. */
export interface ReviewFilter {
  /** The kind that counts. */
  show: ReviewChoice;
  /** Whether resolved comments and finished tasks count too. */
  includeResolved: boolean;
}

/** What a project starts with. */
export const FIRST_REVIEW_FILTER: ReviewFilter = { show: 'everything', includeResolved: false };

/** The name people read for each choice. */
export const REVIEW_CHOICE_NAMES: Readonly<Record<ReviewChoice, string>> = {
  everything: 'Everything', comments: 'Comments', tasks: 'All tasks', mine: 'My tasks', suggestions: 'Suggestions',
};

const MENU_ORDER = ['everything', 'comments', 'tasks', 'mine', 'suggestions'] as const satisfies readonly ReviewChoice[];

/** The choices in menu order. */
export const REVIEW_CHOICES: readonly { value: ReviewChoice; label: string }[] = MENU_ORDER.map((value) => ({ value, label: REVIEW_CHOICE_NAMES[value] }));

/** Whether the filter can let a comment or a task through; both come from another list than suggestions. */
export function wantsDiscussion({ show }: ReviewFilter): boolean {
  return show !== 'suggestions';
}

/** Whether the filter lets suggestions through. */
export function wantsSuggestions({ show }: ReviewFilter): boolean {
  return show === 'everything' || show === 'suggestions';
}

/**
 * Tells whether a comment, task or suggestion counts.
 *
 * @param item - The first item of a thread; a reply has no kind of its own.
 * @param filter - What the person goes through.
 * @param userId - That person, whose tasks `mine` holds.
 * @returns True when the steps stop at it and the panel lists it.
 */
export function matchesReviewFilter(
  { kind, assignee, resolvedAt }: Pick<ReviewItemDto, 'kind' | 'assignee' | 'resolvedAt'>, filter: ReviewFilter, userId: string | null | undefined,
): boolean {
  if (resolvedAt && !filter.includeResolved) return false;
  switch (filter.show) {
    case 'everything': {
      return true;
    }
    case 'comments': {
      return kind === 'comment';
    }
    case 'tasks': {
      return kind === 'task';
    }
    case 'mine': {
      return kind === 'task' && assignee !== undefined && assignee !== null && assignee.id === userId;
    }
    case 'suggestions': {
      return kind === 'suggestion';
    }
  }
}

/**
 * Says that nothing passes the filter.
 *
 * @param filter - What the person goes through.
 * @param place - Where nothing was found.
 * @returns The sentence, without a full stop.
 */
export function nothingToReview({ show, includeResolved }: ReviewFilter, place: 'file' | 'project'): string {
  const open = includeResolved ? '' : 'open ';
  const what: Record<ReviewChoice, string> = {
    everything: `${open}comments, tasks or suggestions`,
    comments: `${open}comments`,
    tasks: `${open}tasks`,
    mine: `${open}tasks assigned to you`,
    // Accepting or rejecting removes a suggestion, so there are no resolved ones to tell apart.
    suggestions: 'suggestions',
  };
  return `No ${what[show]} in this ${place}`;
}
