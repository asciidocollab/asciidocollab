import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReviewQueuePageDto, SuggestionDto } from '@asciidocollab/shared';
import { DecideAllDialog, type DecideAllQuestion } from '@/components/review/decide-all-dialog';
import { DecisionsPage, suggestionDto, untrusted } from '../../helpers/suggestions';

const fetchMock = jest.fn();
const onClose = jest.fn();

function answer(body: unknown): Partial<Response> {
  return { ok: true, status: 200, json: async () => body };
}

function waiting(suggestions: SuggestionDto[], total = suggestions.length): Partial<Response> {
  const body: ReviewQueuePageDto = { entries: suggestions.map((suggestion) => ({ kind: 'suggestion', suggestion })), total, nextCursor: null };
  return answer(body);
}

function ask(question: DecideAllQuestion) {
  render(
    <DecisionsPage>
      <DecideAllDialog question={question} onClose={onClose} />
    </DecisionsPage>,
  );
}

/** Address and body of the last request. */
function sent(): { path: string; body: unknown } {
  const [url, init] = fetchMock.mock.calls.at(-1) ?? [];
  return { path: new URL(String(url), 'http://localhost').pathname, body: JSON.parse(String(init?.body)) };
}

const ELSEWHERE = suggestionDto({ id: 's2', fileId: 'f2', filePath: 'docs/usage.adoc', text: untrusted('Another text'), updatedAt: '2026-12-21T12:00:00.000Z' });

beforeEach(() => {
  onClose.mockReset();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock;
});

describe('DecideAllDialog', () => {
  it('waits for the complete list, then rejects exactly the versions listed', async () => {
    fetchMock.mockResolvedValueOnce(waiting([suggestionDto(), ELSEWHERE])).mockResolvedValue(answer({ rejected: ['s1', 's2'], skipped: [] }));
    ask({ verdict: 'reject', fileId: null });
    const dialog = screen.getByRole('dialog', { name: 'Reject all suggestions in the whole project?' });
    expect(within(dialog).getByRole('button', { name: 'Reject all' })).toHaveAttribute('aria-disabled', 'true');
    expect(within(dialog).getByText('Loading every suggestion…')).toBeInTheDocument();
    const button = await within(dialog).findByRole('button', { name: 'Reject 2' });
    expect(within(dialog).getByText(/docs\/install\.adoc, line 7/)).toBeInTheDocument();
    expect(within(dialog).getByText(/docs\/usage\.adoc, line 7/)).toBeInTheDocument();
    expect(within(dialog).queryByTestId('suggestion-reject')).toBeNull();
    expect(dialog).toHaveTextContent('this cannot be undone');
    fireEvent.click(button);
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(sent().path).toMatch(/\/suggestions\/reject$/));
    expect(sent().body).toEqual({ items: [{ id: 's1', updatedAt: '2026-12-20T12:00:00.000Z' }, { id: 's2', updatedAt: '2026-12-21T12:00:00.000Z' }] });
  });

  it('accepts what can be accepted and says how many it leaves out', async () => {
    fetchMock
      .mockResolvedValueOnce(waiting([suggestionDto(), suggestionDto({ id: 's2', outcome: 'OUTDATED' })]))
      .mockResolvedValue(answer({ accepted: [], acceptedFiles: [], outdated: [], skipped: [] }));
    ask({ verdict: 'accept', fileId: null });
    const button = await screen.findByRole('button', { name: 'Accept 1' });
    expect(screen.getByText('1 suggestion not listed: outdated, or being accepted by somebody else.')).toBeInTheDocument();
    fireEvent.click(button);
    await waitFor(() => expect(sent().path).toMatch(/\/suggestions\/accept$/));
    expect(sent().body).toEqual({ items: [{ id: 's1', updatedAt: '2026-12-20T12:00:00.000Z' }] });
  });

  it('keeps to the file it was opened for, and names what somebody else is accepting', async () => {
    fetchMock.mockResolvedValueOnce(waiting([suggestionDto({ outcome: 'ACCEPTING' }), suggestionDto({ id: 's2', outcome: 'ACCEPTING' })]));
    ask({ verdict: 'reject', fileId: 'f1' });
    expect(screen.getByRole('dialog', { name: 'Reject all suggestions in this file?' })).toBeInTheDocument();
    expect(await screen.findByText('2 suggestions not listed: being accepted by somebody else.')).toBeInTheDocument();
    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('file=f1');
    expect(screen.getByRole('button', { name: 'Reject all' })).toHaveAttribute('aria-disabled', 'true');
  });

  it('says when nothing waits, and decides nothing on Cancel', async () => {
    fetchMock.mockResolvedValueOnce(waiting([]));
    ask({ verdict: 'accept', fileId: null });
    expect(await screen.findByText('No suggestions wait for a decision.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Accept all' }));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('closes on Escape', async () => {
    fetchMock.mockResolvedValueOnce(waiting([suggestionDto()]));
    ask({ verdict: 'accept', fileId: null });
    await screen.findByRole('button', { name: 'Accept 1' });
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('decides nothing when there are too many to show', async () => {
    fetchMock.mockResolvedValueOnce(waiting([suggestionDto()], 5000));
    ask({ verdict: 'reject', fileId: null });
    expect(await screen.findByText(/5000 items wait in the project, too many to show at once/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reject all' })).toHaveAttribute('aria-disabled', 'true');
  });

  it.each([
    ['the server refuses', () => fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) })],
    ['the network fails', () => fetchMock.mockRejectedValueOnce(new Error('offline'))],
  ])('offers to read the list again when %s', async (_case, fail) => {
    fail();
    ask({ verdict: 'reject', fileId: null });
    expect(await screen.findByText('Could not read the suggestions.')).toBeInTheDocument();
    expect(screen.queryByText('Loading every suggestion…')).toBeNull();
    fetchMock.mockResolvedValueOnce(waiting([suggestionDto()]));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: 'Reject 1' })).toBeInTheDocument();
  });
});
