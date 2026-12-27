import React from 'react';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { ReviewItemDto, ThreadDto } from '@asciidocollab/shared';
import type { UseReviewItemsResult } from '@/hooks/use-review-items';
import { CommentRail as FilteredRail, type CommentRailProperties } from '@/components/review/comment-rail';
import { FIRST_REVIEW_FILTER, type ReviewFilter } from '@/lib/review/review-filter';
import { ReviewViewStateProvider, type SelectedThread } from '@/components/review/view-state';
import { useReviewItems } from '@/hooks/use-review-items';
import { chosenOption, pickOption } from '../../helpers/select';
import { recordAnimations } from '../../helpers/motion';
import { threadsWithUnsentText } from '@/lib/review/unsent-text';
import { suggestionsApi } from '@/lib/api/suggestions';
import { DecisionsPage, suggestionDto, untrusted } from '../../helpers/suggestions';

jest.mock('@/components/avatar', () => ({
  Avatar: ({ displayName, avatarKey }: { displayName: string; avatarKey: string | null }) =>
    require('react').createElement('span', { 'data-testid': 'avatar', 'data-avatar-key': avatarKey ?? '', 'aria-label': displayName }),
}));

jest.mock('@/hooks/use-review-items', () => ({ useReviewItems: jest.fn() }));

jest.mock('@/lib/api/review', () => ({
  reactToItem: jest.fn(),
  resolveReviewItem: jest.fn(),
  createReviewItem: jest.fn().mockResolvedValue({ id: 'new' }),
  replyToThread: jest.fn().mockResolvedValue({ id: 'new' }),
  listMentionCandidates: jest.fn().mockResolvedValue({ members: [], agents: [] }),
}));

jest.mock('@/lib/api/suggestions', () => ({ suggestionsApi: { create: jest.fn(), accept: jest.fn(), reject: jest.fn(), undoAccept: jest.fn() } }));

jest.mock('@/components/ui/dropdown-menu', () => ({
  DropdownMenu: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuTrigger: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuContent: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuRadioGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  DropdownMenuRadioItem: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));

/** The rail with a page around it that keeps the filter. */
function CommentRail(properties: Omit<CommentRailProperties, 'filter' | 'onFilterChange'>) {
  const [filter, setFilter] = React.useState<ReviewFilter>(FIRST_REVIEW_FILTER);
  return <FilteredRail {...properties} filter={filter} onFilterChange={setFilter} />;
}

const mockHook = useReviewItems as jest.MockedFunction<typeof useReviewItems>;

const item = (overrides: Partial<ReviewItemDto> = {}): ReviewItemDto => ({
  id: 'r1',
  documentId: 'd1',
  projectId: 'p1',
  kind: 'comment',
  body: 'body',
  author: { id: 'u1', displayName: 'Alice', avatarKey: null },
  reactions: [],
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...overrides,
});

const thread = (root: Partial<ReviewItemDto>): ThreadDto => ({ root: item(root), replies: [] });

function primeHook(threads: ThreadDto[], overrides: Partial<UseReviewItemsResult> = {}) {
  mockHook.mockReturnValue({
    threads,
    ranges: [],
    anchorStates: new Map(),
    currentTexts: new Map(),
    loading: false,
    error: null,
    refetch: jest.fn(),
    status: 'ready' as const,
    ...overrides,
  } satisfies UseReviewItemsResult);
}

const renderRail = () =>
  render(<CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" />);

const shown = () => screen.queryAllByTestId('review-thread-card').map((card) => card.dataset.itemId);

describe('CommentRail', () => {
  beforeEach(() => {
    mockHook.mockReset();
  });

  test('renders the rail shell with a count', () => {
    primeHook([thread({ id: 'c1' }), thread({ id: 'c2' })]);
    renderRail();
    expect(screen.getByTestId('comment-rail')).toBeInTheDocument();
    expect(screen.getByTestId('comment-rail-count')).toHaveTextContent('2');
  });

  const RESOLVED = '2026-12-20T12:00:00.000Z';

  test('hides resolved items until they are asked for', () => {
    primeHook([thread({ id: 'c1' }), thread({ id: 'done', resolvedAt: RESOLVED })]);
    renderRail();
    expect(shown()).toEqual(['c1']);
    fireEvent.click(screen.getByRole('button', { name: 'Include resolved' }));
    expect(shown()).toEqual(['c1', 'done']);
    expect(screen.getByRole('button', { name: 'Include resolved' })).toHaveAttribute('aria-pressed', 'true');
  });

  test('shows one the filter hides while it was selected in the editor, until the filter changes', () => {
    const threads = [thread({ id: 'c1' }), thread({ id: 'done', resolvedAt: RESOLVED })];
    const rail = (activeThreadId: string | null) => (
      <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" selectedThread={activeThreadId === null ? null : { id: activeThreadId }} setActiveThreadId={jest.fn()} />
    );
    primeHook([thread({ id: 'c1' })]);
    const { rerender } = render(rail(null));
    // Selected before the panel has read it.
    rerender(rail('done'));
    expect(shown()).toEqual(['c1']);
    primeHook(threads);
    rerender(rail('done'));
    expect(shown()).toEqual(['c1', 'done']);
    rerender(rail('c1'));
    expect(shown()).toEqual(['c1', 'done']);
    pickOption(screen.getByRole('combobox', { name: 'Show' }), 'Comments');
    expect(shown()).toEqual(['c1']);
  });

  test('lets go of the selected card when it is resolved, and shows it again when it is selected again', () => {
    const rail = (selectedThread: SelectedThread) => (
      <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" selectedThread={selectedThread} setActiveThreadId={jest.fn()} />
    );
    const first = { id: 'c1' };
    primeHook([thread({ id: 'c1' })]);
    const { rerender } = render(rail(first));
    expect(shown()).toEqual(['c1']);
    primeHook([thread({ id: 'c1', resolvedAt: RESOLVED })]);
    rerender(rail(first));
    expect(shown()).toEqual([]);
    rerender(rail({ id: 'c1' }));
    expect(shown()).toEqual(['c1']);
    pickOption(screen.getByRole('combobox', { name: 'Show' }), 'Comments');
    expect(shown()).toEqual([]);
    rerender(rail({ id: 'c1' }));
    expect(shown()).toEqual(['c1']);
  });

  test('lists only the kind that is chosen', () => {
    primeHook([
      thread({ id: 'c1' }),
      thread({ id: 't1', kind: 'task', status: 'open' }),
      thread({ id: 't2', kind: 'task', status: 'open', assignee: { id: 'me', displayName: 'Me', avatarKey: null } }),
    ]);
    render(<CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" currentUserId="me" />);
    const show = screen.getByRole('combobox', { name: 'Show' });
    pickOption(show, 'All tasks');
    expect(shown()).toEqual(['t1', 't2']);
    expect(screen.getByTestId('comment-rail-count')).toHaveTextContent('2');
    expect(chosenOption(show)).toBe('All tasks');
    pickOption(show, 'My tasks');
    expect(shown()).toEqual(['t2']);
  });

  test('keeps a comment that becomes a task in the list until the filter changes', () => {
    primeHook([thread({ id: 'c1' }), thread({ id: 'c2' })]);
    const rail = () => <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" />;
    const { rerender } = render(rail());
    const show = screen.getByRole('combobox', { name: 'Show' });
    pickOption(show, 'Comments');
    primeHook([thread({ id: 'c1', kind: 'task', status: 'open' }), thread({ id: 'c2' })]);
    rerender(rail());
    expect(shown()).toEqual(['c1', 'c2']);
    pickOption(show, 'My tasks');
    expect(shown()).toEqual([]);
    pickOption(show, 'Comments');
    expect(shown()).toEqual(['c2']);
  });

  test('shows a comment just written, whatever the filter lets through', async () => {
    const old = thread({ id: 'c1' });
    primeHook([old]);
    const rail = (pendingAnchor?: CommentRailProperties['pendingAnchor']) => (
      <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" pendingAnchor={pendingAnchor} />
    );
    const { rerender } = render(rail({ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }));
    pickOption(screen.getByRole('combobox', { name: 'Show' }), 'My tasks');
    expect(shown()).toEqual([]);
    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: 'looks good' } });
    fireEvent.click(screen.getByTestId('review-composer-submit'));
    await waitFor(() => expect(screen.getByPlaceholderText('Add a comment…')).toHaveValue(''));
    primeHook([old, thread({ id: 'new' })]);
    rerender(rail());
    expect(shown()).toEqual(['new']);
  });

  test('puts the cursor back in the open form when another passage is chosen', () => {
    primeHook([]);
    const rail = (exact: string) => (
      <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" pendingAnchor={{ quote: { prefix: '', exact, suffix: '' }, lineHint: 1 }} />
    );
    const { rerender } = render(rail('one'));
    const field = screen.getByPlaceholderText('Add a comment…');
    act(() => field.blur());
    expect(field).not.toHaveFocus();
    rerender(rail('two'));
    expect(field).toHaveFocus();
  });

  test('offers to delete everything only while everything is listed', () => {
    primeHook([thread({ id: 'c1' }), thread({ id: 'done', resolvedAt: RESOLVED })]);
    renderRail();
    expect(screen.getByTestId('bulk-delete-document')).toBeDisabled();
    expect(screen.getByText('1 of 2 hidden. Show Everything and Include resolved first.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Include resolved' }));
    expect(screen.getByTestId('bulk-delete-document')).toBeEnabled();
    expect(screen.queryByText(/hidden/)).not.toBeInTheDocument();
  });

  test('shows the empty state when there are no threads', () => {
    primeHook([]);
    renderRail();
    expect(screen.getByTestId('comment-rail-empty')).toBeInTheDocument();
  });

  test('observers get a read-only rail (no reply controls)', () => {
    primeHook([thread({ id: 'c1' })]);
    render(<CommentRail projectId="p1" documentId="d1" ydoc={null} role="observer" />);
    expect(screen.queryByRole('button', { name: /reply/i })).not.toBeInTheDocument();
  });

  test('surfaces a load error', () => {
    primeHook([], { error: new Error('offline') });
    renderRail();
    expect(screen.getByRole('alert')).toHaveTextContent('offline');
  });

  test('a pending anchor pins the new-comment composer for an editor', () => {
    primeHook([]);
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="editor"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
      />,
    );
    expect(screen.getByTestId('comment-composer')).toBeInTheDocument();
  });

  test('an observer never sees the pending composer', () => {
    primeHook([]);
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="observer"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
      />,
    );
    expect(screen.queryByTestId('comment-composer')).not.toBeInTheDocument();
  });

  test('a detached item is routed to the tray rather than the card list', () => {
    primeHook([thread({ id: 'gone', body: 'orphaned' })], {
      anchorStates: new Map([['gone', 'detached']]),
    });
    renderRail();
    expect(screen.getByTestId('detached-tray')).toBeInTheDocument();
    expect(screen.queryByTestId('review-thread-card')).not.toBeInTheDocument();
  });

  test('renders the cards in document order, not in the order the server returned them', () => {
    primeHook(
      [
        thread({ id: 'bottom', createdAt: '2026-01-01T00:00:00.000Z' }),
        thread({ id: 'top', createdAt: '2026-01-03T00:00:00.000Z' }),
        thread({ id: 'middle', createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
      {
        ranges: [
          { id: 'bottom', from: 900, to: 910 },
          { id: 'top', from: 4, to: 9 },
          { id: 'middle', from: 120, to: 130 },
        ],
      },
    );
    renderRail();
    const ids = screen.getAllByTestId('review-thread-card').map((card) => card.dataset.itemId);
    expect(ids).toEqual(['top', 'middle', 'bottom']);
  });

  test('a card whose anchor has not resolved sorts after every located card', () => {
    primeHook(
      [
        thread({ id: 'unresolved', createdAt: '2026-01-01T00:00:00.000Z' }),
        thread({ id: 'located', createdAt: '2026-01-05T00:00:00.000Z' }),
      ],
      { ranges: [{ id: 'located', from: 50, to: 60 }] },
    );
    renderRail();
    const ids = screen.getAllByTestId('review-thread-card').map((card) => card.dataset.itemId);
    expect(ids).toEqual(['located', 'unresolved']);
  });

  test('says what the file has none of', () => {
    primeHook([thread({ id: 'c1', kind: 'comment' })]);
    renderRail();

    const show = screen.getByRole('combobox', { name: 'Show' });
    pickOption(show, 'All tasks');

    expect(screen.getByTestId('comment-rail-empty')).toHaveTextContent('No open tasks in this file.');
  });

  test('submitting the pinned composer refreshes the rail and notifies the layout', async () => {
    const refetch = jest.fn();
    const onMutated = jest.fn();
    const onPendingResolved = jest.fn();
    primeHook([], { refetch });
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="editor"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
        onPendingResolved={onPendingResolved}
        onMutated={onMutated}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: 'looks good' } });
    fireEvent.click(screen.getByTestId('review-composer-submit'));

    await waitFor(() => expect(refetch).toHaveBeenCalled());
    expect(onMutated).toHaveBeenCalled();
    expect(onPendingResolved).toHaveBeenCalled();
  });

  test('submitting the pinned composer without listeners still refreshes the rail', async () => {
    const refetch = jest.fn();
    primeHook([], { refetch });
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="editor"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Add a comment…'), { target: { value: 'looks good' } });
    fireEvent.click(screen.getByTestId('review-composer-submit'));

    await waitFor(() => expect(refetch).toHaveBeenCalled());
  });

  test('cancelling the pinned composer clears the captured selection', () => {
    const onPendingResolved = jest.fn();
    primeHook([]);
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="editor"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
        onPendingResolved={onPendingResolved}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(onPendingResolved).toHaveBeenCalled();
  });

  test('cancelling the pinned composer without a listener leaves it mounted', () => {
    primeHook([]);
    render(
      <CommentRail
        projectId="p1"
        documentId="d1"
        ydoc={null}
        role="editor"
        pendingAnchor={{ quote: { prefix: '', exact: 'x', suffix: '' }, lineHint: 1 }}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.getByTestId('comment-composer')).toBeInTheDocument();
  });

  test('adopts the ambient view-state when no overrides are passed', () => {
    primeHook([thread({ id: 'c1' })]);
    render(
      <ReviewViewStateProvider>
        <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" />
      </ReviewViewStateProvider>,
    );

    const card = screen.getByTestId('review-thread-card');
    fireEvent.mouseEnter(card);
    expect(screen.getByTestId('review-thread-card')).toHaveAttribute('data-hovered');

    fireEvent.click(card);
    expect(screen.getByTestId('review-thread-card')).toHaveAttribute('data-active');
  });

  test('explicit view-state props win over the ambient provider', () => {
    const setHoveredItemId = jest.fn();
    const setActiveThreadId = jest.fn();
    primeHook([thread({ id: 'c1' })]);
    render(
      <ReviewViewStateProvider>
        <CommentRail
          projectId="p1"
          documentId="d1"
          ydoc={null}
          role="editor"
          hoveredItemId="c1"
          setHoveredItemId={setHoveredItemId}
          selectedThread={{ id: 'c1' }}
          setActiveThreadId={setActiveThreadId}
        />
      </ReviewViewStateProvider>,
    );

    const card = screen.getByTestId('review-thread-card');
    expect(card).toHaveAttribute('data-hovered');
    expect(card).toHaveAttribute('data-active');

    fireEvent.mouseEnter(card);
    expect(setHoveredItemId).toHaveBeenCalledWith('c1');
    fireEvent.click(card);
    expect(setActiveThreadId).toHaveBeenCalledWith('c1');
  });

  test('the signed-in author gets an Edit control on their own item', () => {
    primeHook([thread({ id: 'mine', author: { id: 'me', displayName: 'Me', avatarKey: null } })]);
    render(<CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" currentUserId="me" />);
    expect(screen.getByTestId('review-edit')).toBeInTheDocument();
  });

  test('when a thread leaves the list, the cards below it slide up instead of jumping', () => {
    const animations = recordAnimations();
    // Lays each card out by its place in the list, 80 px apart, as a browser would after each render.
    const original = HTMLElement.prototype.getBoundingClientRect;
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const siblings = this.dataset.flipKey === undefined ? [] : [...(this.parentElement?.children ?? [])];
      return DOMRect.fromRect({ x: 0, y: Math.max(siblings.indexOf(this), 0) * 80, width: 300, height: 80 });
    };
    try {
      primeHook([thread({ id: 'c1' }), thread({ id: 'c2' }), thread({ id: 'c3' })]);
      const { rerender } = renderRail();
      primeHook([thread({ id: 'c1' }), thread({ id: 'c3' })]);
      rerender(<CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" />);

      expect(animations.calls).toHaveLength(1);
      const [call] = animations.calls;
      expect(call.element instanceof HTMLElement ? call.element.dataset.flipKey : undefined).toBe('c3');
      expect(call.keyframes[0]).toEqual({ transform: 'translateY(80px)' });
    } finally {
      HTMLElement.prototype.getBoundingClientRect = original;
      animations.restore();
    }
  });
});

const suggested = (id: string, author: string): ThreadDto =>
  thread({ id, kind: 'suggestion', body: '', suggestion: suggestionDto({ id, author: { displayName: author, kind: 'agent' } }) });

describe('a card selected from elsewhere', () => {
  test('comes into view, a comment as well as a suggestion', () => {
    const scrolled: (string | undefined)[] = [];
    Element.prototype.scrollIntoView = function scroll(this: HTMLElement) {
      scrolled.push(this.dataset.thread);
    };
    primeHook([thread({ id: 'c1' }), suggested('s1', 'Robo')]);
    const rail = (id: string | null) => (
      <DecisionsPage>
        <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" selectedThread={id === null ? null : { id }} setActiveThreadId={jest.fn()} />
      </DecisionsPage>
    );
    const { rerender } = render(rail(null));
    expect(scrolled).toEqual([]);
    rerender(rail('c1'));
    rerender(rail('s1'));
    expect(scrolled).toEqual(['c1', 's1']);
    // The same one again, such as the only one a step can reach.
    rerender(rail('s1'));
    expect(scrolled).toEqual(['c1', 's1', 's1']);
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView');
  });
});

describe('suggested changes on the rail', () => {
  const renderWithDecisions = (properties: Partial<React.ComponentProps<typeof CommentRail>> = {}) =>
    render(
      <DecisionsPage>
        <CommentRail projectId="p1" documentId="d1" ydoc={null} role="editor" {...properties} />
      </DecisionsPage>,
    );

  test('stand among the comments in document order, with the text now at their place', () => {
    primeHook([suggested('s1', 'Late'), thread({ id: 'c1' }), suggested('s2', 'Early')], {
      ranges: [
        { id: 's2', from: 1, to: 4 },
        { id: 'c1', from: 5, to: 9 },
        { id: 's1', from: 10, to: 14 },
      ],
      currentTexts: new Map([['s2', 'The odd text'], ['s1', 'The old text']]),
    });
    renderWithDecisions();
    const cards = screen.getAllByTestId(/^(suggestion-card|review-thread-card)$/);
    expect(cards.map((card) => card.dataset.itemId)).toEqual(['s2', 'c1', 's1']);
    expect(cards[0]).toHaveTextContent('The odd text');
    expect(screen.getAllByTestId('suggestion-outdated')).toHaveLength(1);
  });

  test('show what was replied to them, in the list and in the detached tray', () => {
    const replies = [item({ id: 'reply', body: 'I will shorten it', author: null, agent: { grantId: 'g1', agentName: 'Writer', userName: 'Eddie' } })];
    const withReplies = (id: string): ThreadDto => ({ ...suggested(id, 'Writer'), replies });
    primeHook([withReplies('s1'), withReplies('s2')], { anchorStates: new Map([['s2', 'detached']]) });
    renderWithDecisions();
    const lists = screen.getAllByRole('list', { name: 'Replies' });
    expect(lists).toHaveLength(2);
    for (const list of lists) expect(list).toHaveTextContent('I will shorten it');
  });

  test('are decided together under the current filter, and not on the tasks filter', () => {
    primeHook([suggested('s1', 'A'), suggested('s2', 'B')]);
    renderWithDecisions();
    expect(screen.getByRole('button', { name: 'Accept 2' })).toBeInTheDocument();
    const show = screen.getByRole('combobox', { name: 'Show' });
    pickOption(show, 'All tasks');
    expect(screen.queryByTestId('suggestion-bulk-bar')).toBeNull();
  });

  test('stay in the detached tray when their place is gone, without reattach or resolve', () => {
    primeHook([suggested('s1', 'A')], { anchorStates: new Map([['s1', 'detached']]) });
    renderWithDecisions({ onReattach: jest.fn() });
    const tray = screen.getByTestId('detached-tray');
    expect(tray).toHaveTextContent('no longer in the file');
    expect(screen.queryByTestId('detached-reattach')).toBeNull();
    expect(screen.queryByTestId('detached-resolve')).toBeNull();
  });

  test('do not count among the comments a bulk delete removes', () => {
    primeHook([suggested('s1', 'A')]);
    renderWithDecisions();
    expect(screen.getByTestId('bulk-delete-document')).toBeDisabled();
  });

  test('are written for a selected passage, which can become a comment instead', async () => {
    const quote = { prefix: '', exact: 'old', suffix: '' };
    const target = { fileId: 'f1', anchor: { relPos: 'AAEC', quote, lineHint: 1 } };
    const refetch = jest.fn();
    const onPendingResolved = jest.fn();
    primeHook([], { refetch });
    jest.mocked(suggestionsApi.create).mockResolvedValue({ id: 's1' });
    renderWithDecisions({ pendingAnchor: { relPos: 'AAEC', quote }, pendingSuggestion: target, pendingAnswer: 'suggestion', onPendingResolved });
    fireEvent.click(screen.getByRole('tab', { name: 'Comment' }));
    expect(screen.getByTestId('comment-composer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Suggest a change' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Suggested text' }), { target: { value: 'new' } });
    fireEvent.click(screen.getByTestId('suggestion-composer-submit'));
    await waitFor(() => expect(onPendingResolved).toHaveBeenCalled());
    expect(suggestionsApi.create).toHaveBeenCalledWith('p1', { ...target, text: 'new' });
    expect(refetch).toHaveBeenCalled();
  });

  test('knows of a half-written reason on a suggestion that lost its place', () => {
    primeHook([suggested('s1', 'Robo')], { anchorStates: new Map([['s1', 'detached']]) });
    renderWithDecisions();
    fireEvent.click(within(screen.getByTestId('detached-tray')).getByRole('button', { name: 'Reject with a reason' }));
    expect(threadsWithUnsentText()).toEqual([]);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Keep the old name' } });
    expect(threadsWithUnsentText()).toEqual(['s1']);
  });

  test('show viewers what is suggested, without a way to decide', () => {
    primeHook([suggested('s1', 'A')]);
    render(
      <DecisionsPage canDecide={false}>
        <CommentRail projectId="p1" documentId="d1" ydoc={null} role="observer" />
      </DecisionsPage>,
    );
    expect(screen.getByTestId('suggestion-card')).toHaveTextContent(untrusted('Clearer words').text);
    expect(screen.queryByRole('button', { name: 'Accept suggestion' })).toBeNull();
  });
});
