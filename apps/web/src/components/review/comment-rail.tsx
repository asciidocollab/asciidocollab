'use client';

import { IconButton } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as Y from 'yjs';
import { MessagesSquare } from 'lucide-react';
import type { CollabAuthRole, CreateAnchorInput, SuggestionDto, ThreadDto } from '@asciidocollab/shared';
import { useReviewItems } from '@/hooks/use-review-items';
import { useFlipOnRemoval } from '@/hooks/use-flip-on-removal';
import { matchesReviewFilter, nothingToReview, type ReviewFilter } from '@/lib/review/review-filter';
import { sortThreadsByDocumentOrder } from '@/lib/review/order';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { CommentComposer } from './composer';
import { ReviewThreadCard } from './thread-card';
import { ReviewStatusControl, ReviewTaskControls, RevertTaskAction, type TaskMember } from './task-controls';
import type { SelectedThread } from './view-state';
import { IncludeResolvedButton, ReviewFilterSelect } from './review-filter-controls';
import { DetachedTray, type DetachedTrayEntry } from './detached-tray';
import { SuggestionBulkBar } from './suggestion-bulk-bar';
import { SuggestionCard } from './suggestion-card';
import { SuggestionComposer, type SuggestionTarget } from './suggestion-composer';
import { BulkDeleteDocumentAction, DeleteItemAction } from './delete-controls';
import { useReviewViewStateOptional } from './view-state';


/** What a person writes about a selected passage: a comment on it, or a change to it. */
export type PassageAnswer = 'comment' | 'suggestion';

const PASSAGE_ANSWERS: readonly { value: PassageAnswer; label: string }[] = [
  { value: 'comment', label: 'Comment' },
  { value: 'suggestion', label: 'Suggest a change' },
];

/** Properties for {@link CommentRail}. */
export interface CommentRailProperties {
  /** What the person goes through, which the list shows. */
  filter: ReviewFilter;
  /**
   * Changes that.
   *
   * @param filter - What the person goes through from now on.
   */
  onFilterChange: (filter: ReviewFilter) => void;
  /** The owning project id. */
  projectId: string;
  /** The document whose review threads to show. */
  documentId: string;
  /** The live shared Y.Doc backing the editor, or null before collab is ready. */
  ydoc: Y.Doc | null;
  /** The caller's collaboration role; `observer` renders the rail read-only. */
  role: CollabAuthRole;
  /** The signed-in user's id, used to gate the per-item Edit affordance to the author. */
  currentUserId?: string | null;
  /** Gates the underlying fetch (defaults to true). */
  enabled?: boolean;
  /** Whether the file's editor has the toolbar that accepts or rejects all, which the list then does not repeat. */
  hasToolbar?: boolean;
  /**
   * A captured selection anchor for a brand-new comment. When present, the rail
   * shows the new-comment composer pinned at the top. Owned by the editor-wiring task.
   */
  pendingAnchor?: CreateAnchorInput | null;
  /** The same passage as a change to it can be suggested; without it only a comment is offered. */
  pendingSuggestion?: SuggestionTarget | null;
  /** What the composer starts with (defaults to a comment); the person can still switch. */
  pendingAnswer?: PassageAnswer;
  /** Called when the pending new-comment composer is submitted or cancelled. */
  onPendingResolved?: () => void;
  /** Hovered item id override; falls back to ambient view-state then local state. */
  hoveredItemId?: string | null;
  /**
   * Setter paired with {@link CommentRailProperties.hoveredItemId}.
   *
   * @param id - The item id to mark hovered, or null to clear it.
   */
  setHoveredItemId?: (id: string | null) => void;
  /** The selected thread; falls back to ambient view-state then local state. */
  selectedThread?: SelectedThread | null;
  /**
   * Setter paired with {@link CommentRailProperties.selectedThread}.
   *
   * @param id - The thread root id to activate, or null to clear it.
   */
  setActiveThreadId?: (id: string | null) => void;
  /**
   * The project members shown in each task's assignee picker (T034). Sourcing is left to the
   * editor-wiring task; an empty list still renders the "Unassigned" option.
   */
  members?: TaskMember[];
  /**
   * Enters reattach mode for a detached item (T040); the editor-wiring task captures a new
   * selection and calls {@link reanchorReviewItem}. Left undefined hides the Reattach affordance.
   *
   * @param itemId - The root item id the user wants to reattach.
   */
  onReattach?: (itemId: string) => void;
  /**
   * Called after any mutation made from the rail, in addition to the rail's own re-fetch. The layout
   * wires this to its shared review-items instance so the editor highlights, open-count badge, and
   * prev/next navigation refresh immediately rather than waiting for the round-trip SSE signal.
   */
  onMutated?: () => void;
}

/** Whether a thread is a comment or a task, which deleting everything takes; it leaves suggestions alone. */
function isDiscussion({ root }: ThreadDto): boolean {
  return root.suggestion === undefined;
}

/** The key a thread's card carries in the rail. */
function threadKey(thread: ThreadDto): string {
  return thread.root.id;
}

/**
 * The slim right-side review rail: the open document's threads under a single toolbar row holding the
 * filter it shares with the Review tab's steps, the live item count, and the document-scope overflow menu. It renders no title of its own — the
 * Comments view's panel header names it once — so the rail is all list and no chrome. When a
 * `pendingAnchor` is supplied it pins a new-comment composer at the top. It consumes
 * {@link useReviewItems} for data and links to the editor via the ambient
 * {@link useReviewViewStateOptional} view-state (overridable by props).
 */
export function CommentRail({
  filter,
  onFilterChange,
  hasToolbar = false,
  projectId,
  documentId,
  ydoc,
  role,
  currentUserId,
  enabled = true,
  pendingAnchor,
  pendingSuggestion,
  pendingAnswer = 'comment',
  onPendingResolved,
  hoveredItemId,
  setHoveredItemId,
  selectedThread,
  setActiveThreadId,
  members = [],
  onReattach,
  onMutated,
}: CommentRailProperties) {
  const readOnly = role === 'observer';
  const { threads, ranges, anchorStates, currentTexts, loading, error, refetch } = useReviewItems({
    projectId,
    documentId,
    ydoc,
    enabled,
  });

  // Every rail mutation refreshes both the rail's own instance and the layout's shared instance (which
  // drives the editor highlights + count), so the two surfaces never disagree between SSE round-trips.
  const handleRefetch = useCallback(() => {
    refetch();
    onMutated?.();
  }, [refetch, onMutated]);

  const [answer, setAnswer] = useState<PassageAnswer>(pendingAnswer);
  // A new passage starts with what the person asked for, whatever the last one ended with.
  useEffect(() => setAnswer(pendingAnswer), [pendingAnchor, pendingAnswer]);

  // Resolve view-state: explicit props win, then ambient context, then local fallback.
  const ambient = useReviewViewStateOptional();
  const [localHovered, setLocalHovered] = useState<string | null>(null);
  const [localActive, setLocalActive] = useState<string | null>(null);
  const effectiveHovered = hoveredItemId ?? ambient?.hoveredItemId ?? localHovered;
  const effectiveSetHovered = setHoveredItemId ?? ambient?.setHoveredItemId ?? setLocalHovered;
  const effectiveActive = selectedThread?.id ?? ambient?.activeThreadId ?? localActive;
  const effectiveSetActive = setActiveThreadId ?? ambient?.setActiveThreadId ?? setLocalActive;

  // Without a page that tells the selections apart, each id counts once.
  const ownTarget = useMemo<SelectedThread | null>(() => (effectiveActive === null ? null : { id: effectiveActive }), [effectiveActive]);
  const target = selectedThread ?? ownTarget;

  // One selected in the editor may be hidden by the filter, such as a resolved one; it then shows beside the rest
  // until the filter changes. Each selection counts once, also of the same one again: a card that is resolved here
  // leaves the list, and comes back when its passage is clicked.
  const [besides, setBesides] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setBesides((previous) => (previous.size === 0 ? previous : new Set())), [filter]);
  
  // An open one that stops counting while it is listed, such as a comment just turned into a task, stays until then too.
  const [listed, setListed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => setListed((previous) => (previous.size === 0 ? previous : new Set())), [filter]);
  useEffect(() => {
    const counted = threads.filter(({ root }) => matchesReviewFilter(root, filter, currentUserId)).map(({ root }) => root.id);
    setListed((previous) => (counted.every((id) => previous.has(id)) ? previous : new Set([...previous, ...counted])));
  }, [threads, filter, currentUserId]);
  const lookedFor = useRef<SelectedThread | null>(null);
  useEffect(() => {
    if (target === lookedFor.current) return;
    const selected = threads.find(({ root }) => root.id === effectiveActive);
    if (effectiveActive !== null && selected === undefined) return;
    lookedFor.current = target;
    if (selected === undefined || matchesReviewFilter(selected.root, filter, currentUserId)) return;
    setBesides((previous) => new Set([...previous, selected.root.id]));
  }, [target, effectiveActive, threads, filter, currentUserId]);

  // Document order, not creation order: the rail reads top-to-bottom like the document does. The rule
  // is shared with the cross-file panel and the prev/next thread walk (see `@/lib/review/order`), and
  // the split below preserves it in both the card list and the detached tray.
  const visible = sortThreadsByDocumentOrder(
    threads.filter(({ root }) => besides.has(root.id) || (listed.has(root.id) && !root.resolvedAt) || matchesReviewFilter(root, filter, currentUserId)),
    ranges,
  );

  // Detached items can't be pinned in the document, so they surface in the tray instead of the list;
  // section-degraded items stay in the list with an inline indicator (T040).
  const cards: ThreadDto[] = [];
  const detached: DetachedTrayEntry[] = [];
  for (const thread of visible) {
    if (anchorStates.get(thread.root.id) === 'detached') {
      detached.push({ item: thread.root, state: 'detached', replies: thread.replies });
    } else {
      cards.push(thread);
    }
  }

  // A resolved or deleted thread leaves the list; the cards below it slide up rather than jump.
  const cardList = useRef<HTMLDivElement>(null);
  const shownCards = useFlipOnRemoval(cardList, cards, threadKey);

  // The one selected, brought into view each time: a step may reach a card far down the list. One in the tray is up to
  // the tray, which may be folded.
  const scrolledTo = useRef<SelectedThread | null>(null);
  useEffect(() => {
    if (target === scrolledTo.current) return;
    const card = [...(cardList.current?.children ?? [])].find((child) => child instanceof HTMLElement && child.dataset.thread === target?.id);
    if (target !== null && card === undefined) return;
    scrolledTo.current = target;
    card?.scrollIntoView?.({ block: 'nearest' });
  });

  const suggestions = visible.flatMap(({ root }) => root.suggestion ?? []);
  const rootBodies = new Map(threads.map(({ root }) => [root.id, root.body]));
  /** The thread a suggestion was made for, when it is on the rail. */
  const threadAnsweredBy = ({ answersThreadId: id }: SuggestionDto) => {
    const body = id === null ? undefined : rootBodies.get(id);
    return id === null || body === undefined ? undefined : { id, body };
  };
  // Selected, so that it shows whatever the filter lets through.
  const answered = (id: string) => {
    effectiveSetActive(id);
    handleRefetch();
    onPendingResolved?.();
  };

  return (
    <section
      data-testid="comment-rail"
      aria-label="Comments and tasks"
      className="flex h-full min-w-0 flex-col bg-background"
    >
      {/* Toolbar: the filter, the live count and the document-scope ⋯ menu on one row, or two where the
          panel is too narrow for the name of the choice. The list carries
          no title of its own — the Comments view's panel header names it once, above this rail. */}
      <div className="flex flex-wrap items-center gap-1 border-b px-2 py-1">
        <ReviewFilterSelect filter={filter} onFilterChange={onFilterChange} size="compact" />
        <div className="ml-auto flex items-center gap-1">
          <span
            className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
            data-testid="comment-rail-count"
          >
            {visible.length}
          </span>
          <IncludeResolvedButton filter={filter} onFilterChange={onFilterChange} size="compact" named={false} />
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <IconButton size="compact" label="Comment options" opens="menu" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {readOnly ? (
                <div className="px-2 py-1.5 text-sm text-muted-foreground">No actions</div>
              ) : (
                <BulkDeleteDocumentAction
                  projectId={projectId}
                  documentId={documentId}
                  count={threads.filter(isDiscussion).length}
                  hidden={threads.filter(isDiscussion).length - visible.filter(isDiscussion).length}
                  onDeleted={handleRefetch}
                />
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>

      {/* Body. */}
      <div className="flex-1 overflow-y-auto p-2">
        {/* New-comment composer for a captured selection. */}
        {!readOnly && pendingAnchor && (
          <div className="mb-2 flex flex-col gap-2 rounded-lg border bg-card p-2" data-passage-form>
            {pendingSuggestion && (
              <SegmentedControl kind="tabs" label="Answer the passage with" layout="fill" options={PASSAGE_ANSWERS} value={answer} onChange={setAnswer} />
            )}
            {pendingSuggestion && answer === 'suggestion' ? (
              <SuggestionComposer
                key={pendingSuggestion.anchor.relPos}
                projectId={projectId}
                target={pendingSuggestion}
                onSubmitted={answered}
                onCancel={() => onPendingResolved?.()}
              />
            ) : (
            <CommentComposer
              mode="new"
              projectId={projectId}
              documentId={documentId}
              anchor={pendingAnchor}
              autoFocus
              placeholder="Add a comment…"
              setActiveThreadId={effectiveSetActive}
              onSubmitted={answered}
              onCancel={() => onPendingResolved?.()}
            />
            )}
          </div>
        )}

        {error && (
          <p className="px-2 py-4 text-xs text-destructive" role="alert">
            Couldn&apos;t load comments. {error.message}
          </p>
        )}

        {!error && visible.length === 0 && !loading && (
          <div
            className="flex flex-col items-center gap-1 px-4 py-10 text-center text-xs text-muted-foreground"
            data-testid="comment-rail-empty"
          >
            <MessagesSquare className="h-6 w-6" aria-hidden="true" />
            <p>{nothingToReview(filter, 'file')}.</p>
            {!readOnly && !pendingAnchor && (
              <p className="text-[11px]">Select text in the document to start a thread.</p>
            )}
          </div>
        )}

        {suggestions.length > 1 && (
          <div className="mb-2 empty:hidden">
            <SuggestionBulkBar suggestions={suggestions} proposalsOnly={hasToolbar} />
          </div>
        )}

        {/* Detached items whose passage no longer resolves (T040). */}
        <DetachedTray
          projectId={projectId}
          entries={detached}
          selectedThread={target}
          readOnly={readOnly}
          onReattach={onReattach}
          onChanged={handleRefetch}
        />

        <div ref={cardList} className="flex flex-col gap-2">
          {shownCards.map((thread) => (
            <div key={thread.root.id} data-flip-key={thread.root.id} data-thread={thread.root.id}>
              {thread.root.suggestion ? (
                <SuggestionCard
                  suggestion={thread.root.suggestion}
                  answers={threadAnsweredBy(thread.root.suggestion)}
                  replies={thread.replies}
                  currentText={currentTexts.get(thread.root.id)}
                  hovered={effectiveHovered === thread.root.id}
                  active={effectiveActive === thread.root.id}
                  onHover={effectiveSetHovered}
                  onSelect={effectiveSetActive}
                />
              ) : (
                <ReviewThreadCard
                  projectId={projectId}
                  thread={thread}
                  readOnly={readOnly}
                  currentUserId={currentUserId}
                  onChanged={handleRefetch}
                  hoveredItemId={effectiveHovered}
                  activeThreadId={effectiveActive}
                  setHoveredItemId={effectiveSetHovered}
                  setActiveThreadId={effectiveSetActive}
                  anchorState={anchorStates.get(thread.root.id)}
                  statusControl={
                    <ReviewStatusControl
                      projectId={projectId}
                      item={thread.root}
                      readOnly={readOnly}
                      onChanged={handleRefetch}
                    />
                  }
                  taskControls={
                    <ReviewTaskControls
                      projectId={projectId}
                      item={thread.root}
                      members={members}
                      readOnly={readOnly}
                      onChanged={handleRefetch}
                    />
                  }
                  itemMenuExtra={
                    <>
                      <RevertTaskAction
                        projectId={projectId}
                        item={thread.root}
                        readOnly={readOnly}
                        onChanged={handleRefetch}
                      />
                      <DeleteItemAction projectId={projectId} itemId={thread.root.id} onDeleted={handleRefetch} />
                    </>
                  }
                />
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
