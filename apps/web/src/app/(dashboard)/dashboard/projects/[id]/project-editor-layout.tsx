'use client';
import { useLayoutEffect, useState, useCallback, useMemo, useEffect, useRef } from 'react';
import Link from 'next/link';
import { ChevronLeft, Settings, Users } from 'lucide-react';
import { type CreateAnchorInput, type CreateSuggestionInput, type ReviewItemDto } from '@asciidocollab/shared';
import { PanelGroup, Panel, PanelResizeHandle } from 'react-resizable-panels';
import { Button, IconButton } from '@/components/ui/button';
import { ResizeHandle } from '@/components/ui/resize-handle';
import { ProjectAgents } from '@/components/agents/project-agents';
import { agentsByFile } from '@/components/file-tree/agent-activity-marker';
import { useActiveAgents } from '@/hooks/use-active-agents';
import { BackButton } from '@/components/back-button';
import { LogoMark } from '@/components/logo';
import { FileTree } from '@/components/file-tree/file-tree';
import { type EditorGrammarState } from '@/components/editor/asciidoc-editor';
import { useProjectSymbolIndex } from '@/hooks/use-project-symbol-index';
import { IgnoredIssuesBanner } from '@/components/editor/editor-banners';
import { useIgnoredIssues } from '@/hooks/use-ignored-issues';
import { useProjectRenderConfig } from '@/hooks/use-project-render-config';
import { renderOptionAttributes } from '@/lib/asciidoc/render-option-attributes';
import { projectAttributesOf } from '@/lib/asciidoc/render-app-defaults';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import { AsciiDocPreview, isAsciiDocFile } from '@/components/asciidoc-preview';
import { useFileSelection } from '@/hooks/use-file-selection';
import { useFileHistory } from '@/hooks/use-file-history';
import { useEditorPreferences } from '@/hooks/use-editor-preferences';
import { useElementWidth } from '@/hooks/use-element-width';
import { COMMENTS_PANEL_MIN_SIZE, PREVIEW_PANEL_MIN_SIZE, editorPanelMinSize } from '@/lib/editor/editor-panel-min-size';
import { LeftPanel } from '@/components/editor/left-panel';
import { RightPanel } from '@/components/editor/right-panel';
import { RightPanelRail } from '@/components/editor/right-panel-rail';
import { OutlineView } from '@/components/editor/outline-view';
import { CommentsPanelView, type CommentsSubView } from '@/components/editor/comments-panel-view';
import { WritingPanelView, type WritingSubView } from '@/components/editor/writing-panel-view';
import { SearchView } from '@/components/editor/search-view';
import { RibbonChoiceProvider } from '@/components/editor/ribbon/ribbon-choice';
import { NonLiveIndicator } from '@/components/editor/non-live-indicator';
import type { SectionOutlineEntry } from '@/lib/codemirror/asciidoc-outline';
import { DecideAllDialog, ReviewViewStateProvider, SuggestionDecisionsProvider } from '@/components/review';
import type { PassageAnswer, SelectedThread, SuggestionTarget, TaskMember } from '@/components/review';
import { useReviewItems } from '@/hooks/use-review-items';
import { FIRST_REVIEW_FILTER, matchesReviewFilter, type ReviewFilter } from '@/lib/review/review-filter';
import { hasUnsentText, PASSAGE_FORM, threadsWithUnsentText, watchUnsentText } from '@/lib/review/unsent-text';
import type { FileToReview } from '@/lib/review/files-with-review-items';
import { useReviewTools } from '@/hooks/use-review-tools';
import { useReviewWalk, type ReviewWalkProblem } from '@/hooks/use-review-walk';
import { useSuggestionAccept } from '@/hooks/use-suggestion-accept';
import { useAgentFileNotice } from '@/hooks/use-agent-file-notice';
import { useAgentChanges } from '@/hooks/use-agent-changes';
import { useEditorSuggestions } from '@/hooks/use-editor-suggestions';
import { sortThreadsByDocumentOrder } from '@/lib/review/order';
import { reanchorReviewItem } from '@/lib/api/review';
import { membersApi } from '@/lib/api/members';
import { EditorGoToSymbol } from '@/components/editor/editor-go-to-symbol';
import { EditorSymbolRefactor } from '@/components/editor/editor-symbol-refactor';
import { findSymbolUsages, renameSymbol } from '@/lib/api/projects';
import { continuingStoppedRenames } from '@/lib/api/stopped-renames';
import { useProjectEditorState } from '@/app/(dashboard)/dashboard/projects/[id]/use-project-editor-state';
import { useAccessRefresh } from '@/app/(dashboard)/dashboard/projects/[id]/use-access-refresh';
import type { ProjectMemberRole } from '@/lib/api/projects';
import { useManagedCollab } from '@/app/(dashboard)/dashboard/projects/[id]/use-managed-collab';
import { COLLAB_YTEXT_KEY } from '@/lib/editor-config';
import { ConnectionBanner } from '@/components/editor/editor-banners';
import { SessionRefusedNotice } from '@/components/editor/session-refused-notice';
import { useEditorNavigation } from '@/app/(dashboard)/dashboard/projects/[id]/use-editor-navigation';
import { useEditorRestoration } from '@/app/(dashboard)/dashboard/projects/[id]/use-editor-restoration';
import { readLastSelection } from '@/hooks/use-last-selection';
import { PdfExportButton } from '@/components/pdf-export-button';
import { HtmlExportButton } from '@/components/html-export-button';
import { PdfPreviewPanel } from '@/components/pdf-preview-panel';
import { ContentArea } from './content-area';
import { useProjectGit } from './use-project-git';
import { useEditorRenderPipeline } from './use-editor-render-pipeline';
import { GitToolbar } from './git-toolbar';
import { GitDialogs } from './git-dialogs';
import { EditorStatusBanners } from './editor-status-banners';


interface ProjectEditorLayoutProperties {
  projectId: string;
  projectName: string;
  projectDescription: string | null;
  /** Project document language (ISO 639-1) driving the spellchecker, or null when unset. */
  projectLanguage: string | null;
  /** Configured main-file node id, or null when unset. */
  mainFileNodeId: string | null;
  canManage: boolean;
  canEdit: boolean;
  /**
   * Whether the user may mutate the file structure (create/rename/move/delete/upload). Distinct from
   * `canEdit`: it excludes the admin bypass, matching the file-tree API which authorizes on project
   * role only — so a global admin who is merely a viewer here sees no file-mutation buttons that would
   * 403. See page.tsx.
   */
  canModifyFiles: boolean;
  /**
   * Whether the user may write the project's shared grammar dictionary. Excludes the admin bypass for
   * the same reason as {@link canModifyFiles} — `requireDictionaryEditor` authorizes on project role
   * alone — and unlike the document editor nothing else covers it, since a dictionary write is a REST
   * call with no collaboration session to force read-only. See page.tsx.
   */
  canManageDictionary: boolean;
  /** Authenticated user id — scopes the persisted last-selection so accounts stay isolated. */
  userId: string;
}

/** Why the open document cannot be exported yet, or undefined when it can. */
function exportUnavailable(openPath: string | null, configurationReady: boolean): string | undefined {
  if (openPath === null) return 'Open an AsciiDoc file to export it';
  return configurationReady ? undefined : 'Still loading the export settings';
}

/** How much of the width beside the file tree the Comments and Writing panel starts with, in percent. */
const RIGHT_PANEL_SIZE = 30;

/** What the person is told when Previous or Next in the Review tab went nowhere. */
const REVIEW_WALK_PROBLEMS: Readonly<Record<ReviewWalkProblem, string>> = {
  unreadable: 'Could not load the comments. Try again in a moment.',
  unsent: 'The next one is in another file. Send or cancel what you are writing first.',
};

/** The role behind what somebody may do in a project. */
function roleOf(canManage: boolean, canModifyFiles: boolean): ProjectMemberRole {
  if (canManage) return 'owner';
  return canModifyFiles ? 'editor' : 'viewer';
}

/** Three-panel editor layout: collapsible file tree, CM6 editor, AsciiDoc preview. */
export function ProjectEditorLayout({
  projectId,
  projectName,
  projectDescription,
  projectLanguage,
  mainFileNodeId,
  canManage,
  canEdit,
  canModifyFiles,
  canManageDictionary,
  userId,
}: ProjectEditorLayoutProperties) {
  const { selectedFile, contentState, selectFile, clearSelection } = useFileSelection(projectId);

  // Whether this is the user's FIRST time opening this project on this browser — i.e. nothing was
  // ever remembered. Read once at mount (before the restoration effect writes anything), so it
  // reflects the pristine state. Drives the file tree's first-open auto-selection of the main file:
  // when there IS a remembered selection, restoration handles it and this stays false so nothing is
  // auto-selected over it. `readLastSelection` is guarded against an absent localStorage (SSR), where
  // it reads as "first open" — harmless, because the auto-select is an effect that only runs client-side.
  const renameOrContinue = useMemo(() => continuingStoppedRenames(renameSymbol, userId), [userId]);
  const [isFirstOpen] = useState(() => readLastSelection(userId, projectId) === null);

  // Layout-shell + live-content state: main-file selection, sidebar visibility, and the live editor
  // buffer that feeds the preview.
  const {
    mainFile, setMainFile,
    sidebarOpen, setSidebarOpen, sidebarResize,
    liveContent, liveOverlayContent, handleChange,
  } = useProjectEditorState({
    mainFileNodeId,
    selectedFileNodeId: selectedFile?.nodeId ?? null,
    content: contentState.content,
  });

  // Editor preferences (preview style, outline scope/visibility, included-file display).
  const { scrollSyncEnabled, setScrollSyncEnabled, previewStyle, setPreviewStyle, leftPanelTab, setLeftPanelTab, rightPanelTab, setRightPanelTab, showIncludedFiles, setShowIncludedFiles, outlineScope, setOutlineScope, commentsPanelOpen, setCommentsPanelOpen, previewPanelOpen, setPreviewPanelOpen } = useEditorPreferences();
  // Whether the preview panel is shown: a remembered preference, open until the user closes it.
  const previewOpen = previewPanelOpen;
  const collapsePreview = useCallback(() => setPreviewPanelOpen(false), [setPreviewPanelOpen]);

  // The project's render options, the attributes every document starts from: an `image::` target
  // resolves under the project's `imagesdir` where no document line sets one, in the editor as in the
  // preview. One shared request with the render pipeline below.
  const { config: projectRenderConfig } = useProjectRenderConfig(projectId);
  const projectAttributes = useMemo(
    () => renderOptionAttributes(projectAttributesOf(projectRenderConfig, projectLanguage)),
    [projectRenderConfig, projectLanguage],
  );

  const projectOptions = useMemo(() => Object.fromEntries(projectAttributes), [projectAttributes]);
  const ignoredIssues = useIgnoredIssues(projectId, selectedFile?.nodeId ?? null);

  // Cross-file symbol index: rooted at the configured main file, or the open file when
  // none is set. Powers cross-file diagnostics + completion; refreshes when the main
  // file changes and overlays the open file's live content.
  const { index: projectIndex, getIndex: getProjectIndex, getFiles: getProjectFiles, hasFile, refresh: refreshProjectIndex, loadDocument, reachableDocVersion } = useProjectSymbolIndex({
    projectId,
    rootFileId: mainFile ?? selectedFile?.nodeId ?? null,
    openFileId: selectedFile?.nodeId ?? null,
    // Overlay the open file's content only once its editor has produced it; before then `null` keeps
    // the index on the cached/persisted copy so a file switch doesn't transiently blank the open file
    // (which would drop its headings from the assembled outline and re-add them a frame later).
    liveContent: liveOverlayContent,
    projectAttributes,
  });

  // Rename freshness: a rename suggestion's project-wide counts/collision must track a collaborator's
  // edits to ANY project file — including files outside the open document's dependency graph — so this
  // subscription is intentionally unfiltered (the symbol index's content-changed handler filters by
  // reachability, which is too narrow for a project-wide rename). The bumped nonce nudges the editor's
  // rename plugin to re-query while an offer is visible.
  const [renameRefreshNonce, setRenameRefreshNonce] = useState(0);
  // While the SSE stream is down, a collaborator's live edits are not being delivered, so related
  // content may be resolved from last-saved rather than a live session — surface that subtly. Driven
  // by the true connection edges (dropped ⇒ non-live, (re)established ⇒ live), not by a rebuild, so it
  // stays steadily on through an outage and clears exactly when the stream actually recovers.
  const [nonLive, setNonLive] = useState(false);
  // The file node named by the most recent content-changed frame, so the auxiliary cache refetches
  // exactly that file. Shares this subscription's unfiltered reach for the same reason: a theme is
  // never include-reachable, so a reachability-filtered handler would never see a theme edit at all.
  const [changedFileNodeId, setChangedFileNodeId] = useState<string | null>(null);
  useFileTreeEvents(projectId, {
    onContentChanged: (event) => {
      setRenameRefreshNonce((nonce) => nonce + 1);
      setChangedFileNodeId(event.fileNodeId);
    },
    // A collaborator changed the project's main file: update the single source of truth so BOTH the
    // symbol index's root and the preview root re-resolve against the new anchor (no split-brain).
    onMainFileChanged: (event) => setMainFile(event.mainFileNodeId),
    onReconnect: () => setNonLive(true),
    onConnected: () => setNonLive(false),
  });

  // Left-panel Outline view state (028): the live outline lifted from the editor and the cursor line
  // used to mark the current section. Held here so the panel is fed without remounting the editor.
  // Declared before useManagedCollab so cursorLine can be forwarded to presence publishing.
  const [cmOutlineEntries, setOutlineEntries] = useState<SectionOutlineEntry[]>([]);
  const [currentLine, setCurrentLine] = useState<number | null>(null);
  // The line that the editor was scrolled to or the cursor went to, whichever was last. Also kept without a preview.
  const followedLineReference = useRef<number | null>(null);

  // The agents active on this project now: the header list and the file tree's marks read one state.
  const activeAgents = useActiveAgents(projectId);
  const agentsInFiles = useMemo(() => agentsByFile(activeAgents.agents), [activeAgents.agents]);
  // All git-sync wiring: read-model subscriptions, mutation hooks and dialog state.
  const git = useProjectGit({ projectId, canEdit });
  const { statusByFileNodeId } = git;
  const gitOperation = git.activeGitOperation;

  // Collaboration orchestration for the open file: the Yjs binding, the role of its session,
  // offline read-only fallback, presence (feature 024), and the derived editor
  // props (research D6 / EditorMode).
  const {
    presenceByFile,
    projectEnd,
    sessionMayWrite,
    editorCollab,
    collabUnavailable,
    editorCanEdit,
    editorContentOverride,
    editorConnectionState,
    editorRefusal,
    editorKeepsTyping,
    editorContentError,
    editorPending,
  } = useManagedCollab({
    projectId,
    selectedFile,
    contentState,
    canEdit,
    cursorLine: currentLine,
    gitProgress: gitOperation ? `${gitOperation.id}:${gitOperation.state}` : null,
    savedRevision: changedFileNodeId === selectedFile?.nodeId ? renameRefreshNonce : 0,
    onDocumentReplaced: (found) => {
      // The cursor line belongs to the document that is gone.
      setCurrentLine(null);
      handleDocumentReplaced(found);
    },
  });
  useAccessRefresh({ projectId, userId, role: roleOf(canManage, canModifyFiles), sessionMayWrite });
  // For copying what nothing can save any more.
  const getEditorText = editorCollab ? () => editorCollab.doc.getText(COLLAB_YTEXT_KEY).toString() : undefined;
  const openConflicts = useCallback(() => git.setConflictPanelOpen(true), [git.setConflictPanelOpen]);

  // ── Review comments & tasks (feature 038) ──────────────────────────────────────────────────
  // Comments are available only for a collaborative .adoc (a live Y.Doc + document id). The review
  // hook is consumed HERE so the editor decorations and the rail read one shared, live source.
  const commentsAvailable = editorCollab != null;
  const reviewItems = useReviewItems({
    projectId,
    documentId: editorCollab?.documentId ?? '',
    ydoc: editorCollab?.doc ?? null,
    enabled: commentsAvailable,
  });

  // One set of accept, reject and undo for the editor, the rail and the project's review list.
  const suggestionDecisions = useSuggestionAccept(projectId, reviewItems.refetch);
  const { suggestions, decideSuggestion } = useEditorSuggestions(reviewItems, suggestionDecisions, canEdit);
  const agentChanges = useAgentChanges(projectId, selectedFile?.nodeId ?? null, editorCollab?.doc ?? null);
  const agentFileNotice = useAgentFileNotice(projectId, selectedFile?.nodeId ?? null, activeAgents.agents);

  // Two-way editor↔rail linkage state, owned here so both the rail (explicit props) and the editor
  // decorations (activeReviewId prop) read the same active/hovered ids.
  const [selectedThread, setSelectedThread] = useState<SelectedThread | null>(null);
  const activeThreadId = selectedThread?.id ?? null;
  const setActiveThreadId = useCallback((id: string | null) => setSelectedThread(id === null ? null : { id }), []);
  const [hoveredItemId, setHoveredItemId] = useState<string | null>(null);
  // A captured selection anchor pinned as the rail's new-comment composer.
  const [pendingAnchor, setPendingAnchor] = useState<CreateAnchorInput | null>(null);
  // The same passage as a change to it can be suggested, and which of the two the author started.
  const [pendingSuggestion, setPendingSuggestion] = useState<{ target: SuggestionTarget; answer: PassageAnswer } | null>(null);
  // What the person goes through, for the toolbar's steps and the panel alike; it stays while files are opened.
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>(FIRST_REVIEW_FILTER);
  // Whether something was refused because it would take a form with unsent text away.
  const [writingKept, setWritingKept] = useState(false);
  useEffect(() => (writingKept ? watchUnsentText(() => setWritingKept(false)) : undefined), [writingKept]);
  // While set, the next captured selection reattaches this detached item instead of creating one.
  const [reattachItemId, setReattachItemId] = useState<string | null>(null);
  // A cross-document jump requested from the project-wide list: the target file + thread to focus once
  // that document is bound and its threads have loaded (opening a file otherwise clears the focus).
  const [pendingReviewFocus, setPendingReviewFocus] = useState<{ fileNodeId: string; documentId: string; itemId: string } | null>(null);

  // Which surface the comments panel shows: this document's threads or the project-wide task list.
  const [commentsView, setCommentsView] = useState<CommentsSubView>('threads');
  // Live grammar-panel state surfaced from the editor (issues + navigate/apply/dictionary actions).
  const [grammarState, setGrammarState] = useState<EditorGrammarState | null>(null);
  // Writing panel sub-view: the list of issues, the project dictionary, or the rule configuration.
  const [grammarView, setGrammarView] = useState<WritingSubView>('issues');
  // The right panel holds two independent views, and only the comments one needs collaboration.
  // Gating the whole panel on a live Y.Doc hid the Writing view — and the issue count — for every
  // non-collaborative document, even though grammar checking runs locally and was still underlining
  // the text. So the panel is offered when EITHER view has something to show.
  const rightPanelAvailable = commentsAvailable || grammarState !== null;
  // Project members for the assignee picker + whether the current user owns the project.
  const [members, setMembers] = useState<TaskMember[]>([]);
  const [isProjectOwner, setIsProjectOwner] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void membersApi.list(projectId)
      .then((response) => {
        if (cancelled) return;
        setMembers(response.data.members.map((member) => ({ id: member.userId, displayName: member.displayName })));
        setIsProjectOwner(response.data.members.some((member) => member.userId === userId && member.role === 'owner'));
      })
      .catch(() => { /* the picker still renders "Unassigned" with an empty list */ });
    return () => { cancelled = true; };
  }, [projectId, userId]);

  // Every root in document order. It shares the rail's ordering rule so the arrows visit the cards in exactly the
  // order they appear in the rail (including where a detached thread lands).
  const allThreadIds = useMemo(
    () => sortThreadsByDocumentOrder(reviewItems.threads, reviewItems.ranges).map((thread) => thread.root.id),
    [reviewItems.threads, reviewItems.ranges],
  );
  // Those of them Previous and Next stop at. One being decided is listed until the answer is in and the list read again.
  const { decidedIds } = suggestionDecisions;
  const threadIdsInOrder = useMemo(() => {
    const counted = new Set(reviewItems.threads.filter(({ root }) => matchesReviewFilter(root, reviewFilter, userId)).map(({ root }) => root.id));
    return allThreadIds.filter((id) => counted.has(id) && !decidedIds.has(id));
  }, [allThreadIds, reviewItems.threads, reviewFilter, userId, decidedIds]);
  // The filter takes cards out of the panel, and a half-written reply would go with its card.
  const changeReviewFilter = useCallback((next: ReviewFilter) => {
    const writing = new Set(threadsWithUnsentText());
    const hides = reviewItems.threads.some(({ root }) => writing.has(root.id) && !matchesReviewFilter(root, next, userId));
    setWritingKept(hides);
    if (!hides) setReviewFilter(next);
  }, [reviewItems.threads, userId]);
  // The badge counts only what still needs attention, so it stays a count of OPEN comments.
  const openCount = useMemo(
    () => reviewItems.threads.filter((thread) => !thread.root.resolvedAt).length,
    [reviewItems.threads],
  );

  // The right panel may be closed, on its Writing view, or on the project's list: whatever starts or points at a
  // comment of this file has to show the file's list, or the form it opens stays out of sight.
  const showThreads = useCallback(() => {
    setCommentsPanelOpen(true);
    setRightPanelTab('comments');
    setCommentsView('threads');
  }, [setCommentsPanelOpen, setRightPanelTab]);

  // A review marker was clicked in the editor: open the panel, switch to the per-file threads view
  // (the marker belongs to this file), and focus that thread.
  const handleReviewMarkerClick = useCallback((id: string) => {
    showThreads();
    // Pressing in the passage that is already selected places the cursor or starts a drag, which scrolling would spoil.
    setSelectedThread((previous) => ({ id, inView: previous?.id === id }));
  }, [showThreads]);

  // What a form of the panel does once its text is stored, which may be after another file was opened: the comment is
  // then none of that file's, and a form open there is not the one that was sent.
  const openFileId = selectedFile?.nodeId;
  const openFile = useRef(openFileId);
  useLayoutEffect(() => {
    openFile.current = openFileId;
  }, [openFileId]);
  const selectInFile = useCallback((id: string | null) => {
    if (openFile.current === openFileId) setActiveThreadId(id);
  }, [openFileId, setActiveThreadId]);
  const endPassage = useCallback(() => {
    if (openFile.current === openFileId) setPendingAnchor(null);
  }, [openFileId]);

  // A selection was turned into a comment (or a reattach target when one is pending).
  const handleCreateCommentFromSelection = useCallback((anchor: CreateAnchorInput, changed: CreateSuggestionInput['anchor'], answer: PassageAnswer) => {
    if (reattachItemId && answer === 'comment') {
      void reanchorReviewItem(projectId, reattachItemId, { anchor }).then(() => reviewItems.refetch());
      setReattachItemId(null);
      return;
    }
    // The form for this passage would replace the open one, with whatever is written in it.
    if (hasUnsentText(PASSAGE_FORM)) {
      showThreads();
      setWritingKept(true);
      return;
    }
    // Choosing Comment is what reattaches; suggesting a change instead ends the wait, so a comment made later
    // never moves the lost one.
    setReattachItemId(null);
    // The new-comment composer lives in the per-file rail, so surface it even if the cross-file
    // list was showing.
    showThreads();
    setPendingAnchor(anchor);
    setPendingSuggestion(canEdit && openFileId ? { target: { fileId: openFileId, anchor: changed }, answer } : null);
  }, [reattachItemId, projectId, reviewItems, showThreads, canEdit, openFileId]);

  // File + cross-reference navigation, the go-to-symbol palette, and the refactor dialog.
  const {
    scrollRequest, resetScroll, revealRequest, resetReveal, openPathRequest,
    handleScrollLine, handleLineClick, revealLine, handleNavigateToFile, handleNavigateToXref, handleOpenUrl,
    goToSymbolOpen, setGoToSymbolOpen, symbolPathOf, handleSelectSymbol,
    refactorOpen, setRefactorOpen, refactorInitial, openRefactor,
    handleNavigateToUsage, handleSymbolRenamed,
  } = useEditorNavigation({ projectIndex, getProjectIndex, refreshProjectIndex });
  // Stable, like `openRefactor`: the memoized editor toolbar takes both.
  const openGoToSymbol = useCallback(() => setGoToSymbolOpen(true), [setGoToSymbolOpen]);

  // Previous and Next go through the comments of the whole project. They also work with the panel closed, so they open
  // it on the comment they reach.
  const focusThread = useCallback((id: string) => {
    showThreads();
    setActiveThreadId(id);
  }, [showThreads]);
  const threadsSettled = useMemo(() => {
    const placed = new Set(reviewItems.ranges.map(({ id }) => id));
    return allThreadIds.every((id) => placed.has(id) || reviewItems.anchorStates.get(id) === 'detached');
  }, [allThreadIds, reviewItems.ranges, reviewItems.anchorStates]);

  // Last-selection restoration, cursor-line persistence, and the stale-memory
  // cleanup for a missing restored file.
  const { handleSelectFile, handleDocumentReplaced, handleCursorLineChange, initialLine } = useEditorRestoration({
    userId, projectId, selectedFile, contentState, selectFile, clearSelection, revealRequest, resetReveal,
  });

  // The file opened without a shared document, so its comments will not come.
  const withoutSession = selectedFile !== null && editorCollab === null && !editorPending && !contentState.isLoading;
  const settledStatus = reviewItems.status === 'ready' && !threadsSettled ? 'loading' : reviewItems.status;
  // Opened by its id: the file tree on the page may not know a file yet that was just added or renamed.
  const openFileToReview = useCallback(
    ({ id, name, path }: FileToReview) => handleSelectFile(id, name, path, 'file'),
    [handleSelectFile],
  );
  const reviewWalk = useReviewWalk({
    projectId,
    fileId: selectedFile?.nodeId ?? null,
    documentId: editorCollab?.documentId ?? null,
    filter: reviewFilter,
    userId,
    allThreadIds,
    threadIds: threadIdsInOrder,
    decidedIds,
    status: withoutSession ? 'failed' : settledStatus,
    selected: selectedThread,
    passage: pendingAnchor,
    activePlaced: reviewItems.ranges.some(({ id }) => id === activeThreadId),
    onFocus: focusThread,
    onReload: reviewItems.refetch,
    onOpenFile: openFileToReview,
  });

  const walkProblem = reviewWalk.problem === null ? null : REVIEW_WALK_PROBLEMS[reviewWalk.problem];
  const reviewProblem = writingKept ? 'Send or cancel what you are writing first.' : walkProblem;
  const dismissReviewProblem = () => {
    setWritingKept(false);
    reviewWalk.dismissProblem();
  };

  const { tools: reviewTools, question: decideAllQuestion, closeQuestion } = useReviewTools({
    fileId: selectedFile?.nodeId ?? null,
    threads: reviewItems.status === 'ready' ? reviewItems.threads : null,
    busy: suggestionDecisions.busy,
    canDecide: canEdit,
    filter: reviewFilter,
    onFilterChange: changeReviewFilter,
    canStep: reviewWalk.canStep,
    onStep: reviewWalk.step,
  });

  // Make file selection a real browser navigation: each opened file becomes a history entry, so the
  // Back/Forward buttons walk the files visited this session and re-open the previous one through the
  // same selection funnel (remember + cursor restore). Reload restoration stays the localStorage
  // concern of useEditorRestoration above.
  useFileHistory({ selectedFile, selectFile: handleSelectFile });

  // Jump from the project-wide list to an item's passage. When it lives in the open document, focus it
  // in the per-document rail immediately; otherwise open its file and defer focusing until that
  // document is bound and loaded (see the pending-focus effect below).
  const handleNavigateToReviewItem = useCallback((item: ReviewItemDto) => {
    setCommentsPanelOpen(true);
    if (editorCollab && item.documentId === editorCollab.documentId) {
      setCommentsView('threads');
      setActiveThreadId(item.id);
      return;
    }
    const path = item.fileNodeId ? projectIndex?.pathOf(item.fileNodeId) : null;
    if (!item.fileNodeId || !path) return;
    setPendingReviewFocus({ fileNodeId: item.fileNodeId, documentId: item.documentId, itemId: item.id });
    handleNavigateToFile(path);
  }, [editorCollab, projectIndex, handleNavigateToFile, setCommentsPanelOpen]);

  // Apply a deferred cross-document jump once the target document is bound AND its anchor has resolved
  // — not merely once the thread list loaded. Focusing on thread-load alone sets scrollToReview
  // before the freshly-bound doc has produced anchor ranges, so the editor's scroll effect (which keys
  // only on scrollToReview) finds no range and never scrolls. Wait for a resolved range (located or
  // section); a detached item has no passage to scroll to, so focus it as soon as it is known detached.
  useEffect(() => {
    if (!pendingReviewFocus || !editorCollab || editorCollab.documentId !== pendingReviewFocus.documentId) return;
    const { itemId } = pendingReviewFocus;
    if (!reviewItems.threads.some((thread) => thread.root.id === itemId)) return;
    const hasRange = reviewItems.ranges.some((range) => range.id === itemId);
    const detached = reviewItems.anchorStates.get(itemId) === 'detached';
    if (!hasRange && !detached) return;
    setCommentsView('threads');
    setActiveThreadId(itemId);
    setPendingReviewFocus(null);
  }, [pendingReviewFocus, editorCollab, reviewItems.threads, reviewItems.ranges, reviewItems.anchorStates]);

  // Reset the scroll position AND the current-section marker whenever a different file is opened, so the
  // Outline never highlights a row using the previous file's cursor line before the new editor reports
  // its cursor. useLayoutEffect prevents a one-frame flash of the old scroll position / stale highlight.
  useLayoutEffect(() => {
    resetScroll();
    setCurrentLine(null);
    // Clear review interaction state tied to the previous document so a pending composer or an armed
    // reattach never applies to the newly-opened document (which would post an anchor captured against
    // the old document's Y.Text). The active/hover focus is likewise per-document.
    setPendingAnchor(null);
    setPendingSuggestion(null);
    setReattachItemId(null);
    setActiveThreadId(null);
    setHoveredItemId(null);
    setCommentsView('threads');
    // Drop a cross-document jump unless this is the file it was targeting (which the effect above then
    // completes); otherwise a later unrelated open would spuriously focus the stale thread.
    setPendingReviewFocus((previous) => (previous && previous.fileNodeId === selectedFile?.nodeId ? previous : null));
  }, [selectedFile?.nodeId, resetScroll]);
  // The editor also starts anew when the file that is open is picked again.
  useLayoutEffect(() => {
    followedLineReference.current = null;
  }, [selectedFile]);

  // The whole render pipeline for the open document: resolved editor scopes, PDF/HTML export, the
  // live HTML/PDF preview, click-to-source navigation and the assembled outline.
  const pipeline = useEditorRenderPipeline({
    projectId,
    projectName,
    projectLanguage,
    mainFile,
    selectedFile,
    contentState,
    projectIndex,
    getProjectFiles,
    hasFile,
    getProjectIndex,
    loadDocument,
    reachableDocVersion,
    liveContent,
    liveOverlayContent,
    previewOpen,
    previewStyle,
    scrollSyncEnabled,
    outlineScope,
    renameRefreshNonce,
    changedFileNodeId,
    cmOutlineEntries,
    presenceByFile,
    editorPending,
    editorCollab,
    editorConnectionState,
    scrollRequest,
    revealLine,
    handleNavigateToFile,
    handleLineClick,
  });
  const {
    previewMainPath,
    previewRootPath,
    previewPlace,
    previewOpenPath,
    openFileOutsideMainTree,
    assetCache,
    auxiliaryTextCache,
    readProjectFile,
    ensureAssets,
    getAssetBytes,
    assetsSettled,
    assetVersion,
    imageRevisionOf,
    imageRevision,
    projectRenderAttributes,
    printTheme,
    renderConfigLoading,
    exportConfigurationReady,
    exportOpenPath,
    isExportingPdf,
    exportPhase,
    handleExportPdf,
    isExportingHtml,
    htmlExportPhase,
    handleExportHtml,
    previewMode,
    setPreviewMode,
    showPreview,
    previewPdf,
    isPreviewRendering,
    previewPhase,
    previewDiagnostics,
    previewError,
    previewShowsOtherDocument,
    previewStats,
    liveContentLineCount,
    previewContentPending,
    adjustedSourceMap,
    assembledScrollLine,
    handleDiagnosticLocation,
    handlePreviewSourceNavigate,
    handlePdfSourceNavigate,
    handlePdfExactSourceNavigate,
    outlineEntries,
    outlineEffectiveScope,
    outlinePresence,
    handleOutlineHeadingClick,
    handleSearchResultNavigate,
  } = pipeline;

  /** Takes a line that the editor was scrolled to or the cursor went to; an open preview that follows goes there. */
  const followEditor = (line: number) => {
    followedLineReference.current = line;
    if (previewOpen && scrollSyncEnabled) handleScrollLine(line);
  };
  /** Brings the preview to what the editor shows now, also when it went to that line before. */
  const catchUpWithEditor = () => {
    resetScroll();
    if (followedLineReference.current !== null) handleScrollLine(followedLineReference.current);
  };
  // A preview that opens again knows only what was asked for before it was closed. It starts where the editor is
  // now, or at the top when it does not follow it.
  const expandPreview = () => {
    if (scrollSyncEnabled) catchUpWithEditor();
    else resetScroll();
    setPreviewPanelOpen(true);
  };
  const toggleScrollSync = () => {
    if (!scrollSyncEnabled) catchUpWithEditor();
    setScrollSyncEnabled(!scrollSyncEnabled);
  };
  // The other preview starts where this one followed the editor to; without following it starts at the top.
  const changePreviewMode = (mode: 'html' | 'pdf') => {
    if (!scrollSyncEnabled) resetScroll();
    setPreviewMode(mode);
  };

  // The default sizes of the panels on screen have to add up to 100, or the panel library rescales them.
  const previewShown = showPreview && previewOpen;
  const rightPanelShown = rightPanelAvailable && commentsPanelOpen;
  const sharedSize = rightPanelShown ? 100 - RIGHT_PANEL_SIZE : 100;
  // The library sizes panels in percentages; the editor's floor is in pixels, so it follows the group's width.
  const panelsReference = useRef<HTMLDivElement>(null);
  const editorMinSize = editorPanelMinSize(useElementWidth(panelsReference), { preview: previewShown, comments: rightPanelShown });

  return (
    <SuggestionDecisionsProvider decisions={suggestionDecisions} canDecide={canEdit}>
    {/* The editor is full-bleed: it cancels the dashboard <main>'s `p-6` with a negative margin and adds
        that padding back to its height so the rail, editor, and preview reach every edge of the viewport.
        COUPLED to `<main className="…p-6">` in `(dashboard)/layout.tsx`: `-m-6` cancels its padding and
        `3rem` re-adds the top+bottom (2 × the 1.5rem `p-6`). If that padding changes, update BOTH here. */}
    <div className="flex flex-col h-[calc(100%+3rem)] -m-6">
      {/* Header — one line at every width from 1280 px up: the project name truncates, the git cluster
          keeps one primary action (the rest sit in its "Git actions" menu), and below the `2xl`
          breakpoint the export and project links collapse to named, tooltipped icons. Nothing here
          scrolls or clips; `editor-header-fit.spec.ts` measures it at 1280 and 1440 px. */}
      <div className="flex items-center gap-3 h-14 px-3 border-b shrink-0 min-w-0" data-testid="editor-header">
        <BackButton href="/dashboard" label="Back to projects" />
        <LogoMark className="h-5 w-5 text-primary shrink-0" />
        <div className="min-w-0 flex-1 flex flex-col" title={projectName}>
          <span className="font-semibold text-sm truncate">{projectName}</span>
          {projectDescription && (
            <span className="text-xs text-muted-foreground truncate">{projectDescription}</span>
          )}
        </div>
        <div className="flex min-w-0 items-center gap-2">
          <ProjectAgents projectId={projectId} state={activeAgents} canManage={canManage} />
          <NonLiveIndicator active={nonLive} />
          <GitToolbar git={git} canEdit={canEdit} />
          <div className="flex items-center gap-1 shrink-0 border-l pl-2">
            <PdfExportButton
              compact
              onExport={handleExportPdf}
              isExporting={isExportingPdf}
              phase={exportPhase}
              disabledReason={exportUnavailable(exportOpenPath, exportConfigurationReady)}
            />
            {/* The HTML export needs the render config (its packaging/style/theme live there) but not the
                PDF extension bundle, which only the PDF engine runs — so it unlocks a beat earlier. */}
            <HtmlExportButton
              compact
              onExport={handleExportHtml}
              isExporting={isExportingHtml}
              phase={htmlExportPhase}
              disabledReason={exportUnavailable(exportOpenPath, !renderConfigLoading)}
            />
          </div>
          {canManage && (
            <div className="flex items-center gap-1 shrink-0 border-l pl-2">
              <Button asChild variant="outline" size="toolbar" icon={<Settings />} collapsible aria-label="Settings">
                <Link href={`/dashboard/projects/${projectId}/settings`}>Settings</Link>
              </Button>
              <Button asChild variant="outline" size="toolbar" icon={<Users />} collapsible aria-label="Members">
                <Link href={`/dashboard/projects/${projectId}/members`}>Members</Link>
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* Reattach hint: while a detached item awaits a new passage, prompt for a selection. */}
      {reattachItemId && (
        <div className="flex items-center gap-3 border-b bg-primary/10 px-3 py-1.5 text-xs text-foreground shrink-0" role="status">
          <span>Select the new passage in the editor, then choose <strong>Comment</strong> to reattach.</span>
          <Button size="toolbar" variant="outline" layout="end" onClick={() => setReattachItemId(null)}>
            Cancel
          </Button>
        </div>
      )}

      {reviewProblem !== null && (
        <div className="flex items-center gap-3 border-b bg-destructive/10 px-3 py-1.5 text-xs text-foreground shrink-0" role="alert">
          <span>{reviewProblem}</span>
          <Button size="toolbar" variant="outline" layout="end" onClick={dismissReviewProblem}>
            Dismiss
          </Button>
        </div>
      )}

      <EditorStatusBanners git={git} pipeline={pipeline} />
      {projectEnd !== null && (
        <ConnectionBanner
          connectionState="refused"
          refusalNotice={
            <SessionRefusedNotice
              refusal={projectEnd}
              operationKind={null}
              awaitsDecision={false}
              keepsTyping={editorKeepsTyping}
              getText={getEditorText}
            />
          }
        />
      )}

      {/* Body: sidebar + content + preview */}
      <div className="flex flex-1 overflow-hidden">
        {/* File tree panel — resizable via the divider on its right edge. Always rendered: collapsing
            hides the body and leaves the rail, so the panel shrinks to the rail's width rather than
            disappearing behind an anonymous chevron strip. */}
        <div
          data-testid="file-tree-panel"
          style={sidebarOpen ? { width: sidebarResize.width } : undefined}
          className="shrink-0 overflow-hidden"
        >
          <LeftPanel
            activeTab={leftPanelTab}
            onTabChange={setLeftPanelTab}
            collapsed={!sidebarOpen}
            onCollapse={() => setSidebarOpen(false)}
            onExpand={() => setSidebarOpen(true)}
            filesSlot={
              <FileTree
                projectId={projectId}
                canEdit={canModifyFiles}
                onSelectFile={handleSelectFile}
                selectedNodeId={selectedFile?.nodeId ?? null}
                presenceByFile={presenceByFile}
                agentsByFile={agentsInFiles}
                statusByFileNodeId={statusByFileNodeId}
                openPathRequest={openPathRequest}
                // Only on a genuine first open (nothing remembered) — never override a restored selection.
                autoSelectNodeId={isFirstOpen ? mainFileNodeId : null}
                refreshSignal={git.treeRevision}
              />
            }
            outlineSlot={
              <OutlineView
                entries={outlineEntries}
                currentLine={currentLine}
                hasDocument={selectedFile !== null && isAsciiDocFile(selectedFile.nodeName)}
                onHeadingClick={handleOutlineHeadingClick}
                effectiveScope={outlineEffectiveScope}
                outlineScope={previewRootPath ? outlineScope : undefined}
                onScopeChange={previewRootPath ? setOutlineScope : undefined}
                outlinePresence={outlinePresence}
              />
            }
            searchSlot={<SearchView projectId={projectId} onNavigate={handleSearchResultNavigate} />}
          />
        </div>
        {sidebarOpen && (
          <ResizeHandle
            ariaLabel="Resize file tree"
            onPointerDown={sidebarResize.onPointerDown}
            onKeyDown={sidebarResize.onKeyDown}
            isResizing={sidebarResize.isResizing}
          />
        )}

        {/* Editor + Preview + Comments panels. The editor's ContentArea stays mounted in ONE
            stable Panel regardless of previewOpen/commentsPanelOpen — only the preview and comments
            Panels + their resize handles mount/unmount — so toggling either never remounts
            CodeMirror and never loses editor content/cursor/scroll. The whole region is wrapped in
            the review view-state provider so the rail and editor share hover/active linkage. */}
        <ReviewViewStateProvider>
        <div ref={panelsReference} className="flex min-w-0 flex-1 overflow-hidden">
        <PanelGroup direction="horizontal" className="flex-1 overflow-hidden">
          <Panel
            id="editor-content"
            order={1}
            defaultSize={previewShown ? sharedSize / 2 : sharedSize}
            minSize={editorMinSize}
            className="overflow-hidden flex flex-col"
            data-testid="content-panel"
          >
            <RibbonChoiceProvider>
            {/* Above every kind of file: the save may fail after another one was opened. */}
            <IgnoredIssuesBanner problem={ignoredIssues.saveProblem} onDismiss={ignoredIssues.dismissProblem} />
            <ContentArea
              projectOptions={projectOptions}
              selectedFile={selectedFile}
              contentState={contentState}
              canEdit={editorCanEdit}
              canManageDictionary={canManageDictionary}
              canConfigureRules={canEdit}
              projectId={projectId}
              // Blame keys on the OPEN file's own path, never the export root: `exportOpenPath`
              // falls back to the configured main file's path while the open file's own path is
              // still resolving, which would render the main file's authorship against the wrong
              // document. `selectedFile.path` is always the open file's own path.
              openPath={selectedFile?.path ?? null}
              gitConnected={git.gitConnected}
              onGrammarStateChange={setGrammarState}
              assetCache={assetCache}
              auxiliaryTextCache={auxiliaryTextCache}
              projectLanguage={projectLanguage}
              ignoredIssues={ignoredIssues}
              onScrollLine={followEditor}
              onSelectionLine={followEditor}
              onLineClick={previewOpen ? handleLineClick : undefined}
              onNavigateToFile={handleNavigateToFile}
              onNavigateToXref={handleNavigateToXref}
              renameRefreshNonce={renameRefreshNonce}
              renameSymbol={renameOrContinue}
              revealRequest={revealRequest}
              onOpenUrl={handleOpenUrl}
              onChange={handleChange}
              initialLine={initialLine}
              onCursorLineChange={(line) => { setCurrentLine(line); handleCursorLineChange(line); }}
              onOutlineChange={setOutlineEntries}
              collab={editorCollab}
              collabPending={editorPending}
              connectionState={editorConnectionState}
              contentOverride={editorContentOverride}
              contentError={editorContentError}
              refusalNotice={
                editorRefusal && (
                  <SessionRefusedNotice
                    refusal={editorRefusal}
                    operationKind={gitOperation?.kind ?? null}
                    awaitsDecision={
                      gitOperation ? gitOperation.state === 'AWAITING_CONFLICT' : git.gitStatus?.syncStatus === 'CONFLICTED'
                    }
                    keepsTyping={editorKeepsTyping}
                    getText={getEditorText}
                    // The same people who may pull, switch and resolve.
                    onOpenConflicts={canEdit ? openConflicts : undefined}
                  />
                )
              }
              collabUnavailable={collabUnavailable}
              getProjectIndex={getProjectIndex}
              onGoToSymbol={openGoToSymbol}
              onRefactor={openRefactor}
              reviewRanges={commentsAvailable ? reviewItems.ranges : undefined}
              // Hovering a rail card transiently emphasizes its passage; a click-selected thread keeps
              // the emphasis when nothing is hovered. Emphasis never scrolls.
              activeReviewId={commentsAvailable ? (hoveredItemId ?? activeThreadId) : null}
              // Only an explicit navigation (click / prev-next / marker) scrolls to + flashes the passage.
              scrollToReview={commentsAvailable && selectedThread?.inView !== true ? selectedThread : null}
              onReviewMarkerClick={commentsAvailable ? handleReviewMarkerClick : undefined}
              onReviewMarkerHover={commentsAvailable ? setHoveredItemId : undefined}
              onCreateCommentFromSelection={commentsAvailable ? handleCreateCommentFromSelection : undefined}
              suggestions={commentsAvailable ? suggestions : undefined}
              reviewTools={commentsAvailable ? reviewTools : undefined}
              agentChanges={agentChanges}
              agentFileNotice={agentFileNotice.notice}
              onDismissAgentFileNotice={agentFileNotice.dismiss}
              onDecideSuggestion={decideSuggestion}
            />
            </RibbonChoiceProvider>
          </Panel>
          {previewShown && (
            <>
              <PanelResizeHandle data-testid="preview-resize-handle" className="group relative z-10 -mx-[3px] flex w-[7px] shrink-0 cursor-col-resize items-stretch justify-center outline-none">
                <span className="w-px bg-border transition-colors group-hover:bg-primary/60 group-data-[resize-handle-state=drag]:bg-primary" />
              </PanelResizeHandle>
              <Panel id="editor-preview" order={2} defaultSize={sharedSize / 2} minSize={PREVIEW_PANEL_MIN_SIZE} className="overflow-hidden" data-testid="preview-panel">
                {previewMode === 'html' ? (
                  // Deliberately NOT keyed on the open file. A key here remounted the whole panel on
                  // every file switch, which threw away its render engine and reset it to a state that
                  // reads as "nothing to preview" — so each switch cost an engine start-up and flashed
                  // "preview not available" at a file that previews perfectly well. The panel tracks
                  // the open file through its props instead, and keeps its engine across the switch.
                  <AsciiDocPreview
                    content={liveContent}
                    // The live buffer is reset to '' the instant the selection changes, and stays that
                    // way until the newly opened file's content arrives. Only this side knows which of
                    // those an empty buffer is, so it says so rather than leaving the panel to guess.
                    contentPending={previewContentPending}
                    isEnabled={previewOpen}
                    projectId={projectId}
                    mainPath={previewMainPath}
                    getFiles={getProjectFiles}
                    filesVersion={reachableDocVersion}
                    projectAttributes={projectRenderAttributes.attributes}
                    place={previewPlace}
                    openFilePath={previewOpenPath}
                    outsideMainTree={openFileOutsideMainTree}
                    scrollToLine={scrollRequest}
                    onCollapse={collapsePreview}
                    scrollSyncEnabled={scrollSyncEnabled}
                    onToggleScrollSync={toggleScrollSync}
                    previewStyle={previewStyle}
                    onPreviewStyleChange={setPreviewStyle}
                    themeText={printTheme.themeText}
                    themePath={printTheme.themePath}
                    themeChain={printTheme.themeChain}
                    missingTheme={printTheme.missingTheme}
                    // The Print style's fonts come from the project through the SAME asset mechanism
                    // every image and theme font already travels — passed in, never rebuilt.
                    ensureAssets={ensureAssets}
                    getAssetBytes={getAssetBytes}
                    assetVersion={assetVersion}
                    assetsSettled={assetsSettled}
                    imageRevisionOf={imageRevisionOf}
                    imageRevision={imageRevision}
                    onSelectDiagnosticLocation={handleDiagnosticLocation}
                    showIncludedFiles={showIncludedFiles}
                    onOpenInclude={handleNavigateToFile}
                    onNavigateToSource={handlePreviewSourceNavigate}
                    onShowIncludedFilesChange={setShowIncludedFiles}
                    readFile={readProjectFile}
                    readFilesVersion={auxiliaryTextCache.auxiliaryVersion}
                    previewMode={previewMode}
                    onPreviewModeChange={changePreviewMode}
                  />
                ) : (
                  <PdfPreviewPanel
                    pdf={previewPdf ?? null}
                    isRendering={isPreviewRendering}
                    showsOtherDocument={previewShowsOtherDocument}
                    phase={previewPhase}
                    diagnostics={previewDiagnostics}
                    error={previewError}
                    stats={previewStats}
                    onSelectLocation={handleDiagnosticLocation}
                    onNavigateToSource={handlePdfSourceNavigate}
                    onNavigateToExactSource={handlePdfExactSourceNavigate}
                    previewMode={previewMode}
                    onPreviewModeChange={changePreviewMode}
                    // The open file always contributes to the rendered document — it is either the render
                    // root (out-of-tree files preview standalone; see openFileOutsideMainTree) or an
                    // included child of the main document — so its lines always have a rendered position
                    // (exact via the source map, else the proportional fallback) to scroll to.
                    scrollToLine={scrollRequest}
                    sourceMap={adjustedSourceMap}
                    assembledLine={assembledScrollLine}
                    totalLines={liveContentLineCount}
                    outsideMainTree={openFileOutsideMainTree}
                    scrollSyncEnabled={scrollSyncEnabled}
                    onToggleScrollSync={toggleScrollSync}
                    onCollapse={collapsePreview}
                    className="h-full rounded-none border-0"
                  />
                )}
              </Panel>
            </>
          )}
          {/* Collapsed preview: a plain strip standing in for the preview panel, so it keeps the
              preview's PLACE in the row — between the editor and the right panel. Rendered inside
              the group for that reason: the right panel is a member of this group, so anything
              placed after the group would sit beyond its rail instead of before it. */}
          {showPreview && !previewOpen && (
            <div className="flex shrink-0 flex-col items-center border-l px-0.5 py-2">
              <IconButton
                data-testid="preview-panel"
                size="compact"
                label="expand preview"
                tooltip="Show preview"
                icon={<ChevronLeft />}
                onClick={expandPreview}
              />
            </div>
          )}
          {rightPanelShown && (
            <>
              <PanelResizeHandle className="group relative z-10 -mx-[3px] flex w-[7px] shrink-0 cursor-col-resize items-stretch justify-center outline-none">
                <span className="w-px bg-border transition-colors group-hover:bg-primary/60 group-data-[resize-handle-state=drag]:bg-primary" />
              </PanelResizeHandle>
              <Panel
                id="editor-comments"
                order={3}
                // Wider than the pre-rail panel was: the view rail now takes a fixed ~46px out of
                // the panel, and at the old default the control row's tab labels wrapped onto two
                // lines. The min is raised for the same reason.
                defaultSize={RIGHT_PANEL_SIZE}
                minSize={COMMENTS_PANEL_MIN_SIZE}
                maxSize={40}
                collapsible
                className="flex flex-col overflow-hidden"
                data-testid="comments-panel"
              >
                <RightPanel
                  activeTab={rightPanelTab}
                  onTabChange={setRightPanelTab}
                  onCollapse={() => setCommentsPanelOpen(false)}
                  commentCount={openCount}
                  writingCount={grammarState?.diagnostics.length}
                  writingSlot={
                    <WritingPanelView view={grammarView} onViewChange={setGrammarView} grammar={grammarState} />
                  }
                  commentsSlot={
                    editorCollab === null ? (
                      <p className="p-3 text-xs text-muted-foreground">
                        Comments need a live connection to this document. Reload once the collaboration
                        service is reachable.
                      </p>
                    ) : (
                    <CommentsPanelView
                      view={commentsView}
                      onViewChange={setCommentsView}
                      hasToolbar={selectedFile !== null && isAsciiDocFile(selectedFile.nodeName)}
                      canStepThreads={reviewWalk.canStep}
                      onStepThread={reviewWalk.step}
                      filter={reviewFilter}
                      onFilterChange={changeReviewFilter}
                      projectId={projectId}
                      documentId={editorCollab.documentId}
                      ydoc={editorCollab.doc}
                      role={editorCollab.role}
                      currentUserId={userId}
                      isProjectOwner={isProjectOwner}
                      enabled={commentsAvailable}
                      members={members}
                      pendingAnchor={pendingAnchor}
                      pendingSuggestion={pendingSuggestion}
                      onPendingResolved={endPassage}
                      hoveredItemId={hoveredItemId}
                      setHoveredItemId={setHoveredItemId}
                      // A decided suggestion stays selected for the next step, but the list no longer has it.
                      selectedThread={selectedThread !== null && allThreadIds.includes(selectedThread.id) ? selectedThread : null}
                      setActiveThreadId={selectInFile}
                      onReattach={(itemId) => { setCommentsPanelOpen(true); setReattachItemId(itemId); }}
                      onMutated={reviewItems.refetch}
                      onNavigateToItem={handleNavigateToReviewItem}
                    />
                    )
                  }
                />
              </Panel>
            </>
          )}
        </PanelGroup>
        </div>
        </ReviewViewStateProvider>
        {/* Collapsed right panel: the rail stays on screen, exactly as the file tree's does, so the
            open-comment and writing-issue counts remain visible and either view is one click away.
            It is the right-most element because the panel it restores is the right-most panel. */}
        {rightPanelAvailable && !commentsPanelOpen && (
          <RightPanelRail
            activeTab={rightPanelTab}
            onTabChange={setRightPanelTab}
            collapsed
            onExpand={() => setCommentsPanelOpen(true)}
            commentCount={openCount}
            writingCount={grammarState?.diagnostics.length}
          />
        )}
      </div>
      {decideAllQuestion !== null && <DecideAllDialog question={decideAllQuestion} onClose={closeQuestion} />}
      <EditorGoToSymbol
        open={goToSymbolOpen}
        symbols={projectIndex?.symbols ?? []}
        pathOf={symbolPathOf}
        onSelect={handleSelectSymbol}
        onClose={() => setGoToSymbolOpen(false)}
      />
      <EditorSymbolRefactor
        open={refactorOpen}
        projectId={projectId}
        canEdit={canEdit}
        initial={refactorInitial}
        findUsages={findSymbolUsages}
        renameSymbol={renameOrContinue}
        onNavigate={handleNavigateToUsage}
        onRenamed={handleSymbolRenamed}
        onClose={() => setRefactorOpen(false)}
      />
      <GitDialogs
        git={git}
        projectId={projectId}
        presenceByFile={presenceByFile}
        ownOpenFile={selectedFile && contentState.collab ? { nodeId: selectedFile.nodeId, path: selectedFile.path } : null}
      />
    </div>
    </SuggestionDecisionsProvider>
  );
}
