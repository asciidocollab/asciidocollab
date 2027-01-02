import { act, renderHook, waitFor } from '@testing-library/react';
import type { FileSearch, FileToReview } from '@/lib/review/files-with-review-items';
import { useReviewWalk, type ReviewWalkOptions } from '@/hooks/use-review-walk';
import type { SelectedThread } from '@/components/review/view-state';
import { FIRST_REVIEW_FILTER } from '@/lib/review/review-filter';
import type { ProjectEventHandlers } from '@/hooks/use-file-tree-events';

let events: ProjectEventHandlers = {};
jest.mock('@/hooks/use-file-tree-events', () => ({
  useFileTreeEvents: (_projectId: string, handlers: ProjectEventHandlers) => { events = handlers; },
}));
const mockNext = jest.fn<Promise<FileToReview | null>, [FileSearch]>();
jest.mock('@/lib/review/files-with-review-items', () => ({
  nextFileToReview: (search: FileSearch) => mockNext(search),
}));

const B: FileToReview = { id: 'f2', name: 'b.adoc', path: '/b.adoc' };
const onFocus = jest.fn();
const onOpenFile = jest.fn();
const onReload = jest.fn();
const NONE_DECIDED: ReadonlySet<string> = new Set();

/** What a test sets: the selected one by its id. */
type Given = Partial<ReviewWalkOptions> & { activeThreadId?: string | null };

const selections = new Map<string, SelectedThread>();
/** The same object for the same id, as when nobody selects again. */
function selection(id: string): SelectedThread {
  const known = selections.get(id) ?? { id };
  selections.set(id, known);
  return known;
}

/** Without a list of all of them, the filter lets every one through. */
function withAll({ activeThreadId = null, ...options }: Omit<ReviewWalkOptions, 'allThreadIds' | 'selected'> & Given): ReviewWalkOptions {
  return {
    ...options,
    selected: options.selected ?? (activeThreadId === null ? null : selection(activeThreadId)),
    allThreadIds: options.allThreadIds ?? options.threadIds,
  };
}

function start(changes: Given = {}) {
  const first = {
    projectId: 'p1', fileId: 'f1', documentId: 'd1', filter: FIRST_REVIEW_FILTER, userId: 'me', decidedIds: NONE_DECIDED,
    threadIds: ['t1', 't2'], status: 'ready' as const, passage: null, activeThreadId: null, activePlaced: true,
    onFocus, onReload, onOpenFile, ...changes,
  };
  const hook = renderHook((options: ReviewWalkOptions) => useReviewWalk(options), { initialProps: withAll(first) });
  return { ...hook, change: (next: Given) => hook.rerender(withAll({ ...first, ...next })) };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockNext.mockReset().mockResolvedValue(B);
  document.body.innerHTML = '';
});

/** The toolbar's Next, told apart from the one it replaces by its id. */
const button = (id: string) => `<button data-review-step="1" id="${id}">Next</button>`;

describe('useReviewWalk', () => {
  it.each([
    [null, 1, 't1'],
    [null, -1, 't2'],
    ['t1', 1, 't2'],
    ['t2', -1, 't1'],
  ])('stays in the file while it has another: from %s by %i to %s', (activeThreadId, delta, target) => {
    const { result } = start({ activeThreadId });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledWith(target);
    expect(mockNext).not.toHaveBeenCalled();
  });

  it.each([
    ['t2', 1, 'n1'],
    ['t1', -1, 'n2'],
  ])('goes past %s by %i into the next file, and selects once its comments are placed', async (activeThreadId, delta, target) => {
    const fileId = B.id;
    const { result, change } = start({ activeThreadId });
    await act(async () => result.current.step(delta));
    expect(mockNext).toHaveBeenCalledWith({ projectId: 'p1', fileId: 'f1', delta, filter: FIRST_REVIEW_FILTER, userId: 'me', decidedIds: NONE_DECIDED });
    expect(onOpenFile).toHaveBeenCalledWith(B);
    // The page still shows the document that was left, then the new one before its places are known.
    change({ fileId });
    change({ fileId, documentId: null, threadIds: [], status: 'loading' });
    change({ fileId, documentId: 'd9', threadIds: ['n1', 'n2'], status: 'loading' });
    expect(onFocus).not.toHaveBeenCalled();
    change({ fileId, documentId: 'd9', threadIds: ['n1', 'n2'] });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it('starts again in this file when no other has any', async () => {
    mockNext.mockResolvedValue(null);
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(onFocus).toHaveBeenCalledWith('t1');
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it.each([
    ['something changes', () => events.onReviewItemsChanged?.({ type: 'review-items-changed', documentId: null })],
    ['the event stream is back', () => events.onConnected?.()],
  ])('says so when the project has none, until %s', async (_what, happen) => {
    mockNext.mockResolvedValue(null);
    const { result } = start({ threadIds: [] });
    expect(result.current.canStep).toBe(true);
    await act(async () => result.current.step(-1));
    expect(result.current.canStep).toBe(false);
    act(happen);
    expect(result.current.canStep).toBe(true);
  });

  it.each<[string, boolean, readonly string[], number, string]>([
    ['before one that never had a place', false, ['t1', 'new', 't2'], -1, 'new'],
    ['after one that never had a place', false, ['t1', 't2', 'new'], 1, 'new'],
    ['before one that lost its place', true, ['t0', 'new', 't3', 't2'], -1, 'new'],
    ['after one that lost its place, past the last known', true, ['t1', 'new', 't2'], 1, 'new'],
  ])('reaches a comment added %s', (_what, placed, threadIds, delta, target) => {
    const first = placed && delta < 0 ? ['t0', 't2', 't3'] : ['t1', 't2'];
    const { result, change } = start({ activeThreadId: 't2', activePlaced: placed, threadIds: first });
    change({ activeThreadId: 't2', activePlaced: false, threadIds });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it('searches again when something was added while it found nothing', async () => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValueOnce(search.promise);
    const { result } = start({ threadIds: [] });
    act(() => result.current.step(1));
    act(() => events.onReviewItemsChanged?.({ type: 'review-items-changed', documentId: null }));
    await act(async () => search.resolve(null));
    expect(mockNext).toHaveBeenCalledTimes(2);
    expect(onOpenFile).toHaveBeenCalledWith(B);
    expect(result.current.canStep).toBe(true);
  });

  it('has nothing while the only one is being decided, and it again when that failed', async () => {
    mockNext.mockResolvedValue(null);
    const decidedIds = new Set(['s1']);
    const { result, change } = start({ allThreadIds: ['s1'], threadIds: [], activeThreadId: 's1', decidedIds });
    await act(async () => result.current.step(1));
    expect(onFocus).not.toHaveBeenCalled();
    expect(result.current.canStep).toBe(false);
    change({ allThreadIds: ['s1'], threadIds: ['s1'], activeThreadId: 's1', decidedIds: NONE_DECIDED });
    expect(result.current.canStep).toBe(true);
    await act(async () => result.current.step(1));
    expect(onFocus).toHaveBeenCalledWith('s1');
  });

  it('can step again when a decision on suggestions of other files failed', async () => {
    mockNext.mockResolvedValue(null);
    const { result, change } = start({ threadIds: [], decidedIds: new Set(['elsewhere']) });
    await act(async () => result.current.step(1));
    expect(result.current.canStep).toBe(false);
    change({ threadIds: [], decidedIds: NONE_DECIDED });
    expect(result.current.canStep).toBe(true);
  });

  it('searches again, for what is open then, when a decision ended while it found nothing', async () => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValueOnce(search.promise);
    const { result, change } = start({ threadIds: [], decidedIds: new Set(['elsewhere']) });
    act(() => result.current.step(1));
    change({ threadIds: [], decidedIds: NONE_DECIDED });
    await act(async () => search.resolve(null));
    expect(mockNext).toHaveBeenLastCalledWith(expect.objectContaining({ decidedIds: NONE_DECIDED }));
    expect(onOpenFile).toHaveBeenCalledWith(B);
  });

  it('says when the other files could not be read', async () => {
    mockNext.mockRejectedValue(new Error('offline'));
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(result.current.problem).toBe('unreadable');
    act(() => result.current.dismissProblem());
    expect(result.current.problem).toBeNull();
  });

  it.each<[string, Given]>([
    ['the same one was selected again', { selected: { id: 't2' } }],
    ['someone started to answer a passage', { passage: {} }],
  ])('drops a search that ends after %s', async (_what, happened) => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValue(search.promise);
    const { result, change } = start({ activeThreadId: 't2' });
    act(() => result.current.step(1));
    change(happened);
    await act(async () => search.resolve(B));
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it.each(['resolves', 'rejects'])('drops a search that %s after another file was opened', async (how) => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValue(search.promise);
    const { result, change } = start({ activeThreadId: 't2' });
    act(() => result.current.step(1));
    change({ fileId: 'f3' });
    await act(async () => (how === 'resolves' ? search.resolve(B) : search.reject(new Error('offline'))));
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(result.current.problem).toBeNull();
  });

  it('forgets where it was going when the person opens another file instead', async () => {
    const { result, change } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    change({ fileId: 'f3', documentId: 'd3', threadIds: ['x1'] });
    change({ fileId: 'f2', documentId: 'd2', threadIds: ['n1'] });
    expect(onFocus).not.toHaveBeenCalled();
  });

  it('gives the focus back to its button, which the new file’s toolbar replaced', async () => {
    document.body.innerHTML = '<button data-review-step="1">Next</button>';
    document.querySelector('button')?.focus();
    const { result, change } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    document.body.innerHTML = '<div inert><button data-review-step="1">Copy</button></div><button data-review-step="1" id="new">Next</button>';
    change({ fileId: 'f2', documentId: 'd2', threadIds: ['n1'] });
    await waitFor(() => expect(document.activeElement?.id).toBe('new'));
  });

  it('gives the focus to More tools where its button has moved there', async () => {
    document.body.innerHTML = '<button data-review-step="1">Next</button>';
    document.querySelector('button')?.focus();
    const { result, change } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    document.body.innerHTML = '<div data-item="more-tools"><button id="more">More tools</button></div>';
    change({ fileId: 'f2', documentId: 'd2', threadIds: ['n1'] });
    await waitFor(() => expect(document.activeElement?.id).toBe('more'));
  });

  it('stops saying that text is unsent once it was sent, or the filter changed', async () => {
    document.body.innerHTML = '<form data-unsent="true"></form>';
    const { result, change } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(result.current.problem).toBe('unsent');
    document.body.innerHTML = '';
    await waitFor(() => expect(result.current.problem).toBeNull());

    document.body.innerHTML = '<form data-unsent="true"></form>';
    await act(async () => result.current.step(1));
    expect(result.current.problem).toBe('unsent');
    change({ activeThreadId: 't2', filter: { show: 'tasks', includeResolved: false } });
    expect(result.current.problem).toBeNull();
  });

  it('waits for the comments of the open file instead of skipping them', () => {
    const { result, change } = start({ threadIds: [], status: 'loading' });
    act(() => result.current.step(1));
    expect(onFocus).not.toHaveBeenCalled();
    change({ threadIds: ['t1', 't2'], status: 'ready' });
    expect(onFocus).toHaveBeenCalledWith('t1');
    expect(mockNext).not.toHaveBeenCalled();
  });

  it('goes on into the next file when the open one turns out to have none', async () => {
    const { result, change } = start({ threadIds: [], status: 'loading' });
    act(() => result.current.step(1));
    await act(async () => change({ threadIds: [], status: 'ready' }));
    expect(onOpenFile).toHaveBeenCalledWith(B);
  });

  it('reads the comments of the file again when that had failed, and says when it fails again', () => {
    const { result, change } = start({ threadIds: [], status: 'failed' });
    act(() => {
      result.current.step(1);
      change({ threadIds: [], status: 'loading' });
    });
    expect(onReload).toHaveBeenCalledTimes(1);
    expect(result.current.problem).toBeNull();
    change({ threadIds: [], status: 'failed' });
    expect(result.current.problem).toBe('unreadable');
    expect(result.current.canStep).toBe(true);
  });

  it.each([
    ['steps back', (hook: ReturnType<typeof start>) => act(() => hook.result.current.step(-1))],
    ['selects another one', (hook: ReturnType<typeof start>) => hook.change({ activeThreadId: 't1' })],
  ])('opens no file when the person %s before the search ends', async (_what, act_) => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValue(search.promise);
    const hook = start({ activeThreadId: 't2' });
    act(() => hook.result.current.step(1));
    act_(hook);
    await act(async () => search.resolve(B));
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  describe('when the file it opened turns out to have nothing left', () => {
    const C: FileToReview = { id: 'f3', name: 'c.adoc', path: '/c.adoc' };
    const inB = { fileId: 'f2', documentId: 'd2', threadIds: [] };
    const inC = { fileId: 'f3', documentId: 'd3', threadIds: [] };
    /** Steps out of the first file into B, whose comments are not read yet. */
    async function enterB(delta = 1) {
      const hook = start({ activeThreadId: delta > 0 ? 't2' : 't1' });
      await act(async () => hook.result.current.step(delta));
      hook.change({ ...inB, status: 'loading' });
      return hook;
    }

    it.each([
      [1, 'n1'],
      [-1, 'n2'],
    ])('goes on by %i into the one after it, once the list is read', async (delta, target) => {
      const { change } = await enterB(delta);
      mockNext.mockResolvedValue(C);
      await act(async () => {});
      expect(mockNext).toHaveBeenCalledTimes(1);
      await act(async () => change({ ...inB, decidedIds: new Set(['s1']) }));
      expect(mockNext).toHaveBeenLastCalledWith(expect.objectContaining({ fileId: 'f2', delta }));
      expect(onOpenFile).toHaveBeenLastCalledWith(C);
      change({ ...inC, threadIds: ['n1', 'n2'] });
      expect(onFocus).toHaveBeenCalledTimes(1);
      expect(onFocus).toHaveBeenCalledWith(target);
    });

    it('says that there is nothing when no other file has any', async () => {
      const { result, change } = await enterB();
      mockNext.mockResolvedValue(null);
      await act(async () => change(inB));
      expect(result.current.canStep).toBe(false);
      expect(onOpenFile).toHaveBeenCalledTimes(1);
    });

    it('does not select what arrives in the file after the step has ended', async () => {
      const { result, change } = await enterB();
      mockNext.mockResolvedValue(null);
      await act(async () => change(inB));
      expect(result.current.canStep).toBe(false);
      const searches = mockNext.mock.calls.length;
      await act(async () => change({ ...inB, threadIds: ['late'] }));
      expect(onFocus).not.toHaveBeenCalled();
      expect(mockNext).toHaveBeenCalledTimes(searches);
    });

    it('ends after one round when the server keeps naming files that show nothing', async () => {
      const { result, change } = await enterB();
      mockNext.mockImplementation(async ({ fileId }) => (fileId === 'f2' ? C : B));
      await act(async () => change(inB));
      await act(async () => change(inC));
      expect(onOpenFile.mock.calls).toEqual([[B], [C]]);
      expect(result.current.canStep).toBe(false);
    });

    it('goes back into one it passed when something was added since', async () => {
      const { change } = await enterB();
      mockNext.mockImplementation(async ({ fileId }) => (fileId === 'f2' ? C : B));
      await act(async () => change(inB));
      act(() => events.onReviewItemsChanged?.({ type: 'review-items-changed', documentId: null }));
      await act(async () => change(inC));
      expect(onOpenFile.mock.calls).toEqual([[B], [C], [B]]);
      change({ ...inB, threadIds: ['new'] });
      expect(onFocus).toHaveBeenCalledWith('new');
    });

    it.each<[string, Given]>([
      ['selected one', { ...inB, selected: { id: 'x' } }],
      ['started to answer a passage', { ...inB, passage: {} }],
      ['opened another file', { ...inC, threadIds: ['x'] }],
    ])('goes no further once the person %s, before or during the search', async (_what, happened) => {
      const before = await enterB();
      before.change({ ...happened, status: 'loading' });
      await act(async () => before.change(happened));
      expect(mockNext).toHaveBeenCalledTimes(1);
      before.unmount();

      onOpenFile.mockClear();
      const during = await enterB();
      const search = Promise.withResolvers<FileToReview | null>();
      mockNext.mockReturnValue(search.promise);
      during.change(inB);
      during.change(happened);
      await act(async () => search.resolve(C));
      expect(onOpenFile.mock.calls).toEqual([[B]]);
      expect(onFocus).not.toHaveBeenCalled();
    });

    it('keeps the focus on its button over all the files it passes', async () => {
      document.body.innerHTML = button('a');
      document.querySelector('button')?.focus();
      const { change } = await enterB();
      mockNext.mockResolvedValue(C);
      document.body.innerHTML = button('b');
      await act(async () => change(inB));
      expect(document.activeElement?.id).toBe('b');
      document.body.innerHTML = button('c');
      change({ ...inC, threadIds: ['n1'] });
      expect(document.activeElement?.id).toBe('c');
    });
  });

  it('does not leave a file in which something is written but not sent', async () => {
    document.body.innerHTML = '<form data-unsent="true"></form>';
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(result.current.problem).toBe('unsent');
    expect(onOpenFile).not.toHaveBeenCalled();
    act(() => result.current.step(-1));
    expect(result.current.problem).toBeNull();
  });

  it('still goes round within the file over what is being written, when no other has any', async () => {
    mockNext.mockResolvedValue(null);
    document.body.innerHTML = '<form data-unsent="true"></form>';
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(result.current.problem).toBeNull();
    expect(onFocus).toHaveBeenCalledWith('t1');
  });

  it.each([
    [1, 't3'],
    [-1, 't1'],
  ])('goes on by %i from where the selected one was once it is decided and gone', (delta, target) => {
    const { result, change } = start({ threadIds: ['t1', 't2', 't3'], activeThreadId: 't2' });
    change({ threadIds: ['t1', 't3'], activeThreadId: 't2' });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it.each([
    [1, 'c4'],
    [-1, 'c0'],
  ])('goes on by %i to what is left of the file when several were decided together', (delta, target) => {
    const { result, change } = start({ threadIds: ['c0', 's1', 's2', 's3', 'c4'], activeThreadId: 's3' });
    change({ threadIds: ['c0', 'c4'], activeThreadId: 's3' });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it.each([
    [1, 'c3'],
    [-1, 'c1'],
  ])('goes on by %i from its old place while and after an accepted one leaves the text', (delta, target) => {
    const { result, change } = start({ threadIds: ['c1', 's2', 'c3', 'c4'], activeThreadId: 's2' });
    change({ threadIds: ['c1', 'c3', 'c4', 's2'], activeThreadId: 's2', activePlaced: false });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenLastCalledWith(target);
    change({ threadIds: ['c1', 'c3', 'c4'], activeThreadId: 's2', activePlaced: false });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledTimes(2);
    expect(onFocus).toHaveBeenLastCalledWith(target);
  });

  it.each([
    [1, 't4'],
    [-1, 't1'],
  ])('goes on by %i from one the filter hides to the nearest it does not', (delta, target) => {
    const filter = { show: 'tasks', includeResolved: false } as const;
    const { result } = start({ filter, allThreadIds: ['t1', 'c2', 'c3', 't4'], threadIds: ['t1', 't4'], activeThreadId: 'c2' });
    act(() => result.current.step(delta));
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it('drops a search, and that there was nothing, when the filter changes', async () => {
    const filter = { show: 'mine', includeResolved: false } as const;
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValueOnce(search.promise).mockResolvedValue(null);
    const { result, change } = start({ threadIds: [] });
    act(() => result.current.step(1));
    change({ threadIds: [], filter });
    await act(async () => search.resolve(B));
    expect(onOpenFile).not.toHaveBeenCalled();
    await act(async () => result.current.step(1));
    expect(mockNext).toHaveBeenLastCalledWith(expect.objectContaining({ filter }));
    expect(result.current.canStep).toBe(false);
    change({ threadIds: [], filter: { ...filter, includeResolved: true } });
    expect(result.current.canStep).toBe(true);
  });

  it('goes on into the next file when the last one of this file is decided and gone', async () => {
    const { result, change } = start({ activeThreadId: 't2' });
    change({ threadIds: ['t1'], activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(onOpenFile).toHaveBeenCalledWith(B);
  });

  it('stays when the writing started during the search', async () => {
    const search = Promise.withResolvers<FileToReview | null>();
    mockNext.mockReturnValue(search.promise);
    const { result } = start({ activeThreadId: 't2' });
    act(() => result.current.step(1));
    document.body.innerHTML = '<form data-unsent="true"></form>';
    await act(async () => search.resolve(B));
    expect(result.current.problem).toBe('unsent');
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('keeps its step while the comments move, so the toolbar is not rendered again', () => {
    const { result, change } = start();
    const { step } = result.current;
    change({ threadIds: ['t2', 't1'], activeThreadId: 't1' });
    expect(result.current.step).toBe(step);
  });

  it('does nothing without an open file', async () => {
    const { result } = start({ fileId: null, documentId: null, threadIds: [] });
    await act(async () => result.current.step(1));
    expect(mockNext).not.toHaveBeenCalled();
  });
});
