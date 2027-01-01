import { act, renderHook } from '@testing-library/react';
import { useReplacedDocument, type ReplacedDocumentOptions } from '@/hooks/use-replaced-document';
import type { ProjectEventHandlers } from '@/hooks/use-file-tree-events';
import { getCollabDocumentInfo } from '@/lib/api/collab';

jest.mock('@/lib/api/collab', () => ({ getCollabDocumentInfo: jest.fn() }));
let mockHandlers: ProjectEventHandlers = {};
jest.mock('@/hooks/use-file-tree-events', () => ({
  useFileTreeEvents: (_projectId: string, handlers: ProjectEventHandlers) => { mockHandlers = handlers; },
}));

const askApi = jest.mocked(getCollabDocumentInfo);
const onReplaced = jest.fn();
const OPEN: ReplacedDocumentOptions = { projectId: 'demo', nodeId: 'welcome', yjsStateId: 'old', isGone: false, onReplaced };
const withState = (yjsStateId: string) => ({ yjsStateId, documentId: 'd', role: 'observer' as const });

const open = (changes: Partial<ReplacedDocumentOptions> = {}) =>
  renderHook((options: ReplacedDocumentOptions) => useReplacedDocument(options), { initialProps: { ...OPEN, ...changes } });
const connectAgain = () => act(async () => { mockHandlers.onConnected?.(); });
const rest = () => act(async () => {});
const later = () => act(async () => { await jest.runOnlyPendingTimersAsync(); });

beforeEach(() => {
  askApi.mockReset().mockResolvedValue(withState('new'));
  onReplaced.mockReset();
});

describe('useReplacedDocument', () => {
  it('opens the file again when its document is gone and it has another', async () => {
    const { rerender } = open();
    await rest();
    expect(askApi).not.toHaveBeenCalled();
    rerender({ ...OPEN, isGone: true });
    await rest();
    expect(askApi).toHaveBeenCalledWith('demo', 'welcome');
    expect(onReplaced).toHaveBeenCalledTimes(1);
  });

  it('opens it again when the API is back and the old document is still open', async () => {
    open();
    await connectAgain();
    expect(onReplaced).toHaveBeenCalledTimes(1);
  });

  it('looks again when the document goes after the connection came back', async () => {
    askApi.mockResolvedValueOnce(withState('old'));
    const { rerender } = open();
    await connectAgain();
    expect(onReplaced).not.toHaveBeenCalled();
    rerender({ ...OPEN, isGone: true });
    await rest();
    expect(onReplaced).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the file has the same document', () => askApi.mockResolvedValue(withState('old'))],
    ['the file was deleted', () => askApi.mockResolvedValue(null)],
  ])('leaves the page alone when %s', async (_case, prepare) => {
    prepare();
    open({ isGone: true });
    await connectAgain();
    expect(askApi).toHaveBeenCalledTimes(2);
    expect(onReplaced).not.toHaveBeenCalled();
  });

  describe('without an answer', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('asks again until there is one, and then no more', async () => {
      askApi.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'));
      open({ isGone: true });
      await later();
      expect(onReplaced).not.toHaveBeenCalled();
      await later();
      expect(onReplaced).toHaveBeenCalledTimes(1);
      await later();
      expect(askApi).toHaveBeenCalledTimes(3);
    });

    it('asks no more once another document is open', async () => {
      askApi.mockRejectedValue(new Error('offline'));
      const { rerender } = open({ isGone: true });
      await rest();
      rerender({ ...OPEN, nodeId: 'other', yjsStateId: 'another' });
      await later();
      expect(askApi).toHaveBeenCalledTimes(1);
      expect(onReplaced).not.toHaveBeenCalled();
    });

    it('asks no more when the request fails after another document was opened', async () => {
      const held = Promise.withResolvers<null>();
      askApi.mockReturnValue(held.promise);
      const { rerender } = open({ isGone: true });
      rerender({ ...OPEN, nodeId: 'other', yjsStateId: 'another' });
      await act(async () => { held.reject(new Error('offline')); });
      await later();
      expect(askApi).toHaveBeenCalledTimes(1);
    });
  });

  it('asks nothing for a file without a shared document, or with no file open', async () => {
    const { rerender } = open({ yjsStateId: undefined });
    await connectAgain();
    rerender({ ...OPEN, nodeId: undefined });
    await connectAgain();
    expect(askApi).not.toHaveBeenCalled();
  });

  it('forgets an answer for a file that is no longer open', async () => {
    const held = Promise.withResolvers<ReturnType<typeof withState>>();
    askApi.mockReturnValue(held.promise);
    const { rerender } = open();
    await connectAgain();
    rerender({ ...OPEN, nodeId: 'other', yjsStateId: 'another' });
    await act(async () => { held.resolve(withState('new')); });
    expect(onReplaced).not.toHaveBeenCalled();
  });
});
