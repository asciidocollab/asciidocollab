import { renderHook, act, waitFor } from '@testing-library/react';
import { useIgnoredIssues } from '@/hooks/use-ignored-issues';
import { grammarApi } from '@/lib/api/grammar';
import type { IgnoredIssue, IgnoredIssueListDto } from '@asciidocollab/shared';

jest.mock('@/lib/api/grammar', () => ({
  grammarApi: { listIgnoredIssues: jest.fn(), addIgnoredIssue: jest.fn() },
}));

const mockedApi = jest.mocked(grammarApi);

const GRAMMER: IgnoredIssue = { rule: 'SpellCheck', text: 'grammer', before: 'this is', after: 'at work' };
const ALOT: IgnoredIssue = { ...GRAMMER, text: 'alot' };

/** A list answer holding these issues of one file. */
function listOf(documentId: string, ...issues: IgnoredIssue[]): { data: IgnoredIssueListDto } {
  return { data: { issues: issues.map((issue) => ({ documentId, ...issue })) } };
}

describe('useIgnoredIssues', () => {
  beforeEach(() => {
    mockedApi.listIgnoredIssues.mockReset().mockResolvedValue(listOf('doc1', GRAMMER));
    mockedApi.addIgnoredIssue.mockReset().mockResolvedValue();
  });

  it('loads what the user ignored in each file of the project', async () => {
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    await waitFor(() => expect(result.current.byFile.get('doc1')).toEqual([{ documentId: 'doc1', ...GRAMMER }]));
    expect(mockedApi.listIgnoredIssues).toHaveBeenCalledWith('p1');
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);
  });

  it('hides an issue at once and saves only that one', async () => {
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    await waitFor(() => expect(result.current.byFile.size).toBe(1));
    act(() => result.current.ignore('doc1', ALOT));
    expect(result.current.byFile.get('doc1')).toHaveLength(2);
    expect(mockedApi.addIgnoredIssue).toHaveBeenCalledWith('doc1', ALOT);
    await act(async () => {});
    expect(result.current.byFile.get('doc1')).toHaveLength(2);
  });

  it('keeps an issue that was ignored before the list arrived', async () => {
    const list = Promise.withResolvers<{ data: IgnoredIssueListDto }>();
    mockedApi.listIgnoredIssues.mockReturnValue(list.promise);
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    act(() => result.current.ignore('doc1', ALOT));
    await act(async () => list.resolve(listOf('doc1', GRAMMER)));
    expect(result.current.byFile.get('doc1')?.map((issue) => issue.text)).toEqual(['grammer', 'alot']);
  });

  it('shows an issue again, and says so, when it could not be saved', async () => {
    mockedApi.addIgnoredIssue.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    await waitFor(() => expect(result.current.byFile.size).toBe(1));
    await act(async () => result.current.ignore('doc1', ALOT));
    expect(result.current.byFile.get('doc1')?.map((issue) => issue.text)).toEqual(['grammer']);
    expect(result.current.saveProblem).toMatch(/could not be ignored/);
    act(() => result.current.dismissProblem());
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);
  });

  it('says that the list could not be loaded when the answer holds none', async () => {
    mockedApi.listIgnoredIssues.mockResolvedValue(JSON.parse('{"data":{}}'));
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    await waitFor(() => expect(result.current.loadProblem).toMatch(/could not be loaded/));
  });

  it('says that the list could not be loaded, and still lets the user ignore', async () => {
    mockedApi.listIgnoredIssues.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useIgnoredIssues('p1', 'doc1'));
    await waitFor(() => expect(result.current.loadProblem).toMatch(/could not be loaded/));
    act(() => result.current.ignore('doc1', ALOT));
    expect(result.current.byFile.get('doc1')).toHaveLength(1);
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);
  });

  it('loads the list again with each file, and keeps what was ignored meanwhile', async () => {
    const { result, rerender } = renderHook(({ file }) => useIgnoredIssues('p1', file), { initialProps: { file: 'doc1' } });
    await waitFor(() => expect(result.current.byFile.size).toBe(1));
    act(() => result.current.ignore('doc1', ALOT));
    const before = result.current.byFile;

    rerender({ file: 'doc2' });
    await waitFor(() => expect(mockedApi.listIgnoredIssues).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(result.current.byFile).toBe(before); // the same list again checks nothing again

    mockedApi.listIgnoredIssues.mockResolvedValue(listOf('doc1', GRAMMER, ALOT, { ...ALOT, before: 'elsewhere' }));
    rerender({ file: 'doc3' });
    await waitFor(() => expect(result.current.byFile.get('doc1')).toHaveLength(3));
  });

  it('makes up for a failed load with the next file, and says nothing when a later one fails', async () => {
    mockedApi.listIgnoredIssues.mockRejectedValueOnce(new Error('offline'));
    const { result, rerender } = renderHook(({ file }) => useIgnoredIssues('p1', file), { initialProps: { file: 'doc1' } });
    await waitFor(() => expect(result.current.loadProblem).toMatch(/could not be loaded/));
    rerender({ file: 'doc2' });
    await waitFor(() => expect(result.current.byFile.size).toBe(1));
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);

    mockedApi.listIgnoredIssues.mockRejectedValueOnce(new Error('offline'));
    rerender({ file: 'doc3' });
    await act(async () => {});
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);
    expect(result.current.byFile.size).toBe(1);
  });

  it('keeps saying that an issue was not saved when the next load fails too', async () => {
    const { result, rerender } = renderHook(({ file }) => useIgnoredIssues('p1', file), { initialProps: { file: 'doc1' } });
    await waitFor(() => expect(result.current.byFile.size).toBe(1));
    mockedApi.addIgnoredIssue.mockRejectedValue(new Error('offline'));
    mockedApi.listIgnoredIssues.mockRejectedValue(new Error('offline'));
    await act(async () => result.current.ignore('doc1', ALOT));
    rerender({ file: 'doc2' });
    await act(async () => {});
    expect(result.current.saveProblem).toMatch(/could not be ignored/);
  });

  it('drops the answers for a project that was left', async () => {
    const answers: { resolve: (answer: { data: IgnoredIssueListDto }) => void; reject: () => void }[] = [];
    mockedApi.listIgnoredIssues.mockImplementation(
      () => new Promise((resolve, reject) => answers.push({ resolve, reject: () => reject(new Error('offline')) })),
    );
    const { result, rerender } = renderHook(({ id }) => useIgnoredIssues(id, null), { initialProps: { id: 'p1' } });
    rerender({ id: 'p2' });
    rerender({ id: 'p3' });
    await act(async () => {
      answers[0].resolve(listOf('doc1', GRAMMER));
      answers[1].reject();
    });
    expect(result.current.byFile.size).toBe(0);
    expect([result.current.loadProblem, result.current.saveProblem]).toEqual([null, null]);
  });
});
