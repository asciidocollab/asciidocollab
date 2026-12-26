import type { ReviewItemDto } from '@asciidocollab/shared';
import { matchesReviewFilter, nothingToReview, REVIEW_CHOICES, type ReviewChoice } from '@/lib/review/review-filter';

type Item = Pick<ReviewItemDto, 'kind' | 'assignee' | 'resolvedAt'>;
const ME = { id: 'me', displayName: 'Me', avatarKey: null };
const COMMENT: Item = { kind: 'comment' };
const TASK: Item = { kind: 'task' };
const FREED: Item = { kind: 'task', assignee: null };
const MINE: Item = { kind: 'task', assignee: ME };
const THEIRS: Item = { kind: 'task', assignee: { ...ME, id: 'other' } };
const SUGGESTION: Item = { kind: 'suggestion' };

describe('matchesReviewFilter', () => {
  const all = [COMMENT, TASK, FREED, MINE, THEIRS, SUGGESTION];
  const expected: Record<ReviewChoice, Item[]> = {
    everything: all, comments: [COMMENT], tasks: [TASK, FREED, MINE, THEIRS], mine: [MINE], suggestions: [SUGGESTION],
  };

  it.each(REVIEW_CHOICES)('lets the right kinds through for $label', ({ value: show }) => {
    expect(all.filter((item) => matchesReviewFilter(item, { show, includeResolved: false }, 'me'))).toEqual(expected[show]);
  });

  it('counts resolved ones only when asked, and still by kind', () => {
    const done = { ...MINE, resolvedAt: '2026-12-20T12:00:00.000Z' };
    expect(matchesReviewFilter(done, { show: 'mine', includeResolved: false }, 'me')).toBe(false);
    expect(matchesReviewFilter(done, { show: 'mine', includeResolved: true }, 'me')).toBe(true);
    expect(matchesReviewFilter(done, { show: 'comments', includeResolved: true }, 'me')).toBe(false);
  });

  it('takes nothing for the tasks of nobody', () => {
    expect(all.filter((item) => matchesReviewFilter(item, { show: 'mine', includeResolved: false }, undefined))).toEqual([]);
  });
});

describe('nothingToReview', () => {
  it.each([
    ['everything', false, 'project', 'No open comments, tasks or suggestions in this project'],
    ['comments', true, 'file', 'No comments in this file'],
    ['tasks', false, 'file', 'No open tasks in this file'],
    ['mine', false, 'project', 'No open tasks assigned to you in this project'],
    ['suggestions', false, 'file', 'No suggestions in this file'],
  ] as const)('names %s, resolved ones %s, in the %s', (show, includeResolved, place, text) => {
    expect(nothingToReview({ show, includeResolved }, place)).toBe(text);
  });
});
