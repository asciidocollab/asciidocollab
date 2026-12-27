import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReviewQueuePageDto, SuggestionDto } from '@asciidocollab/shared';
import { useWaitingSuggestions, WAITING_SUGGESTIONS_MAX } from '@/hooks/use-waiting-suggestions';
import { suggestionDto } from '../helpers/suggestions';

const fetchMock = jest.fn();

function page(suggestions: SuggestionDto[], nextCursor: string | null = null, total = suggestions.length): Partial<Response> {
  const body: ReviewQueuePageDto = { entries: suggestions.map((suggestion) => ({ kind: 'suggestion', suggestion })), total, nextCursor };
  return { ok: true, status: 200, json: async () => body };
}

function asked(call: number): URL {
  return new URL(String(fetchMock.mock.calls[call]?.[0]), 'http://localhost');
}

beforeEach(() => {
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});

describe('useWaitingSuggestions', () => {
  it('reads every page before it calls the list ready', async () => {
    fetchMock.mockResolvedValueOnce(page([suggestionDto()], '1_s1', 2)).mockResolvedValueOnce(page([suggestionDto({ id: 's2' })], null, 2));
    const { result } = renderHook(() => useWaitingSuggestions('p1', null));
    expect(result.current.waiting).toEqual({ kind: 'loading' });
    await waitFor(() => expect(result.current.waiting.kind).toBe('ready'));
    expect(result.current.waiting).toEqual({ kind: 'ready', suggestions: [suggestionDto(), suggestionDto({ id: 's2' })] });
    expect(asked(0).searchParams.has('file')).toBe(false);
    expect(asked(0).searchParams.get('limit')).toBe('100');
    expect(asked(1).searchParams.get('cursor')).toBe('1_s1');
  });

  it('keeps to one file when asked to', async () => {
    fetchMock.mockResolvedValueOnce(page([]));
    const { result } = renderHook(() => useWaitingSuggestions('p1', 'f1'));
    await waitFor(() => expect(result.current.waiting).toEqual({ kind: 'ready', suggestions: [] }));
    expect(asked(0).searchParams.get('file')).toBe('f1');
  });

  it('leaves out what agents ask to have approved', async () => {
    const body: ReviewQueuePageDto = {
      entries: [
        {
          kind: 'pending-action',
          pendingAction: {
            id: 'a1', projectId: 'p1', kind: 'DELETE', state: 'PENDING', summary: 'Deletes install.adoc', effects: [], grantId: 'g1',
            agent: { displayName: 'Writer', kind: 'agent' }, actsFor: 'Eddie', askedBy: null, mayApprove: true, mayReject: true, image: null,
            createdAt: '2026-12-20T12:00:00.000Z', decidedBy: null, failureReason: null, expiresAt: '2026-12-27T12:00:00.000Z',
          },
        },
        { kind: 'suggestion', suggestion: suggestionDto() },
      ],
      total: 2,
      nextCursor: null,
    };
    fetchMock.mockResolvedValueOnce({ ok: true, status: 200, json: async () => body });
    const { result } = renderHook(() => useWaitingSuggestions('p1', null));
    await waitFor(() => expect(result.current.waiting).toEqual({ kind: 'ready', suggestions: [suggestionDto()] }));
  });

  it('gives no partial list when there are too many', async () => {
    fetchMock.mockResolvedValueOnce(page([suggestionDto()], '1_s1', WAITING_SUGGESTIONS_MAX + 1));
    const { result } = renderHook(() => useWaitingSuggestions('p1', null));
    await waitFor(() => expect(result.current.waiting).toEqual({ kind: 'too-many', total: WAITING_SUGGESTIONS_MAX + 1 }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the server refuses', () => fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })],
    ['the network fails', () => fetchMock.mockRejectedValueOnce(new Error('offline'))],
  ])('says so when %s, and reads again on request', async (_case, fail) => {
    fail();
    const { result } = renderHook(() => useWaitingSuggestions('p1', null));
    await waitFor(() => expect(result.current.waiting).toEqual({ kind: 'error' }));
    fetchMock.mockResolvedValueOnce(page([suggestionDto()]));
    act(() => result.current.reload());
    await waitFor(() => expect(result.current.waiting.kind).toBe('ready'));
  });

  it('drops an answer that comes after another file was asked for', async () => {
    const first = Promise.withResolvers<Partial<Response>>();
    fetchMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(page([suggestionDto({ id: 's2' })]));
    const { result, rerender } = renderHook(({ file }) => useWaitingSuggestions('p1', file), { initialProps: { file: 'f1' } });
    rerender({ file: 'f2' });
    await waitFor(() => expect(result.current.waiting.kind).toBe('ready'));
    await act(async () => first.resolve(page([suggestionDto()])));
    expect(result.current.waiting).toEqual({ kind: 'ready', suggestions: [suggestionDto({ id: 's2' })] });
  });

  it('drops a failure that comes after another file was asked for', async () => {
    const first = Promise.withResolvers<Partial<Response>>();
    fetchMock.mockReturnValueOnce(first.promise).mockResolvedValueOnce(page([suggestionDto({ id: 's2' })]));
    const { result, rerender } = renderHook(({ file }) => useWaitingSuggestions('p1', file), { initialProps: { file: 'f1' } });
    rerender({ file: 'f2' });
    await waitFor(() => expect(result.current.waiting.kind).toBe('ready'));
    await act(async () => first.reject(new Error('offline')));
    expect(result.current.waiting.kind).toBe('ready');
  });
});
