import { act, renderHook } from '@testing-library/react';
import type { ReviewItemDto, SuggestionDto, ThreadDto } from '@asciidocollab/shared';
import { useReviewTools, type ReviewToolsOptions } from '@/hooks/use-review-tools';
import { suggestionDto } from '../helpers/suggestions';

function thread(id: string, suggestion?: SuggestionDto): ThreadDto {
  const root: ReviewItemDto = {
    id, projectId: 'p1', documentId: 'd1', kind: 'comment', author: { id: 'u1', displayName: 'Vera', avatarKey: null }, body: 'Hello', reactions: [],
    createdAt: '2026-12-20T12:00:00.000Z', updatedAt: '2026-12-20T12:00:00.000Z', suggestion,
  };
  return { root, replies: [] };
}

const onStep = jest.fn();
const onFilterChange = jest.fn();
const filter = { show: 'mine', includeResolved: true } as const;

function start(changes: Partial<ReviewToolsOptions> = {}) {
  return renderHook(() => useReviewTools({ fileId: 'f1', threads: [], busy: false, canDecide: true, filter, onFilterChange, canStep: true, onStep, ...changes }));
}

beforeEach(() => jest.clearAllMocks());

describe('useReviewTools', () => {
  const open = suggestionDto();
  const outdated = suggestionDto({ id: 's2', outcome: 'OUTDATED' });
  const accepting = suggestionDto({ id: 's3', outcome: 'ACCEPTING' });
  const threads = [thread('t1'), thread('s1', open), thread('s2', outdated), thread('s3', accepting)];

  it('counts what each decision can still reach', () => {
    const { result } = start({ threads });
    expect(result.current.tools).toMatchObject({ canStep: true, decisions: { acceptable: 1, rejectable: 2, busy: false } });
  });

  it('does not take comments it has not read for none', () => {
    expect(start({ threads: null }).result.current.tools.decisions).toMatchObject({ acceptable: null, rejectable: null });
  });

  it('shows the list first for every decision', () => {
    const { result } = start({ threads });
    act(() => result.current.tools.decisions?.onAcceptFile());
    expect(result.current.question).toEqual({ verdict: 'accept', fileId: 'f1' });
    act(() => result.current.tools.decisions?.onRejectFile());
    expect(result.current.question).toEqual({ verdict: 'reject', fileId: 'f1' });
    act(() => result.current.tools.decisions?.onAcceptProject());
    expect(result.current.question).toEqual({ verdict: 'accept', fileId: null });
    act(() => result.current.tools.decisions?.onRejectProject());
    expect(result.current.question).toEqual({ verdict: 'reject', fileId: null });
    act(() => result.current.closeQuestion());
    expect(result.current.question).toBeNull();
  });

  it('offers a reader the steps and no decisions', () => {
    const { result } = start({ threads, canDecide: false });
    expect(result.current.tools).toEqual({ filter, onFilterChange, canStep: true, onStep, decisions: undefined });
  });

  it('passes on that there is nothing to step through', () => {
    expect(start({ canStep: false }).result.current.tools.canStep).toBe(false);
  });
});
