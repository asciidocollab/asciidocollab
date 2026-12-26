import { act, renderHook, waitFor } from '@testing-library/react';
import { useReviewWalk, type ReviewWalkOptions } from '@/hooks/use-review-walk';
import type { ProjectEventHandlers } from '@/hooks/use-file-tree-events';

let events: ProjectEventHandlers = {};
jest.mock('@/hooks/use-file-tree-events', () => ({
  useFileTreeEvents: (_projectId: string, handlers: ProjectEventHandlers) => { events = handlers; },
}));
const mockFiles = jest.fn<Promise<string[]>, [string]>();
jest.mock('@/lib/review/files-with-review-items', () => ({
  ...jest.requireActual<object>('@/lib/review/files-with-review-items'),
  filesWithReviewItems: (projectId: string) => mockFiles(projectId),
}));

const PATHS: Readonly<Record<string, string>> = { f1: 'a.adoc', f2: 'b.adoc', f3: 'c.adoc' };
const onFocus = jest.fn();
const onOpenFile = jest.fn();
const pathOf = (id: string) => PATHS[id] ?? null;

function start(changes: Partial<ReviewWalkOptions> = {}) {
  const first: ReviewWalkOptions = {
    projectId: 'p1', fileId: 'f1', documentId: 'd1', threadIds: ['t1', 't2'], settled: true, activeThreadId: null, onFocus, pathOf, onOpenFile, ...changes,
  };
  const hook = renderHook((options: ReviewWalkOptions) => useReviewWalk(options), { initialProps: first });
  return { ...hook, change: (next: Partial<ReviewWalkOptions>) => hook.rerender({ ...first, ...next }) };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockFiles.mockReset().mockResolvedValue(['f1', 'f2', 'f3']);
  document.body.innerHTML = '';
});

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
    expect(mockFiles).not.toHaveBeenCalled();
  });

  it.each([
    ['t2', 1, 'b.adoc', 'f2', 'n1'],
    ['t1', -1, 'c.adoc', 'f3', 'n2'],
  ])('goes past %s by %i into %s, and selects once its comments are placed', async (activeThreadId, delta, path, fileId, target) => {
    const { result, change } = start({ activeThreadId });
    await act(async () => result.current.step(delta));
    expect(onOpenFile).toHaveBeenCalledWith(path);
    // The page still shows the document that was left, then the new one before its places are known.
    change({ fileId });
    change({ fileId, documentId: null, threadIds: [] });
    change({ fileId, documentId: 'd9', threadIds: [] });
    change({ fileId, documentId: 'd9', threadIds: ['n1', 'n2'], settled: false });
    expect(onFocus).not.toHaveBeenCalled();
    change({ fileId, documentId: 'd9', threadIds: ['n1', 'n2'] });
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onFocus).toHaveBeenCalledWith(target);
  });

  it('starts again in this file when no other has any', async () => {
    mockFiles.mockResolvedValue(['f1', 'gone']);
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(onFocus).toHaveBeenCalledWith('t1');
    expect(onOpenFile).not.toHaveBeenCalled();
  });

  it('says so when the project has none, until something may have been added', async () => {
    mockFiles.mockResolvedValue([]);
    const { result } = start({ threadIds: [] });
    expect(result.current.canStep).toBe(true);
    await act(async () => result.current.step(-1));
    expect(result.current.canStep).toBe(false);
    act(() => events.onReviewItemsChanged?.({ type: 'review-items-changed', documentId: null }));
    expect(result.current.canStep).toBe(true);
  });

  it('walks from the start when no file is open', async () => {
    const { result } = start({ fileId: null, documentId: null, threadIds: [] });
    await act(async () => result.current.step(1));
    expect(onOpenFile).toHaveBeenCalledWith('a.adoc');
  });

  it('says when the other files could not be read', async () => {
    mockFiles.mockRejectedValue(new Error('offline'));
    const { result } = start({ activeThreadId: 't2' });
    await act(async () => result.current.step(1));
    expect(result.current.failed).toBe(true);
    act(() => result.current.dismissFailure());
    expect(result.current.failed).toBe(false);
  });

  it.each(['resolves', 'rejects'])('drops a search that %s after another file was opened', async (how) => {
    const search = Promise.withResolvers<string[]>();
    mockFiles.mockReturnValue(search.promise);
    const { result, change } = start({ activeThreadId: 't2' });
    act(() => result.current.step(1));
    change({ fileId: 'f3' });
    await act(async () => (how === 'resolves' ? search.resolve(['f2']) : search.reject(new Error('offline'))));
    expect(onOpenFile).not.toHaveBeenCalled();
    expect(result.current.failed).toBe(false);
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
});
