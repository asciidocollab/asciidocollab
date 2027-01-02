'use client';
import { useEffect, useState } from 'react';
import { useCollabDocument, type ConnectionState, type EndedProject, type SessionRefusal } from '@/hooks/use-collab-document';
import { useUnsentState } from '@/hooks/use-unsent-text';
import { useProjectPresence } from '@/hooks/use-project-presence';
import { useReplacedDocument } from '@/hooks/use-replaced-document';
import { useCurrentUser } from '@/contexts/current-user-context';
import { getDocumentContent } from '@/lib/api/file-content';
import { MISSING_TEXT } from '@/components/editor/session-refused-notice';
import { isProjectEnd, isSessionEnd, type ProjectEnd } from '@/lib/collab/session-end';
import type { SelectedFile, SelectedFileCollab, FileContentState } from '@/hooks/use-file-selection';
import type { CollabBinding } from '@/components/editor/asciidoc-editor';

interface ManagedCollabOptions {
  projectId: string;
  selectedFile: SelectedFile | null;
  contentState: FileContentState;
  canEdit: boolean;
  // 1-based cursor line in the open file, published via awareness for outline presence.
  cursorLine?: number | null;
  /** Changes whenever the project's git operation moves on, which is when a refused session may open. */
  gitProgress?: string | null;
  /** Counts the changes others saved to the open file. */
  savedRevision?: number;
  /**
   * Opens the file again, when it has another shared document than the open one.
   *
   * @param found - The one it has now.
   */
  onDocumentReplaced: (found: SelectedFileCollab) => void;
}

interface ManagedCollab {
  /** Project-wide open-file presence map for the file tree (feature 024). */
  presenceByFile: ReturnType<typeof useProjectPresence>;
  /** Live collaboration binding for the selected file, or null off the collab path. */
  editorCollab: CollabBinding | null;
  /** True when the file is editable text with no collaborative document (shown read-only). */
  collabUnavailable: boolean;
  /** Whether the editor may accept edits given the collaboration mode. */
  editorCanEdit: boolean;
  /** Content to render instead of contentState.content (read-only, while there is no session). */
  editorContentOverride: string | null | undefined;
  /** Why the project ended for this person while it was open, or null. Nothing in it can be edited or saved then. */
  projectEnd: ProjectEnd | null;
  /** What the server lets this person do in the open file, or null until it has said so. */
  sessionMayWrite: boolean | null;
  /** Collaboration connection state for the editor's status banner, or undefined for a file without a document. */
  editorConnectionState: ConnectionState | undefined;
  /** Why the server turned the editing session away, or null when it did not or the project ended. */
  editorRefusal: SessionRefusal | null;
  /** True when there is no session and the document has typing the server has not received. */
  editorKeepsTyping: boolean;
  /** Set when there is no session and the saved text could not be read either. */
  editorContentError: string | null;
  /** True while neither the synced document nor the saved text is there to be shown. */
  editorPending: boolean;
}

/** How long to wait before the saved text is read again after a failed attempt. */
const CONTENT_RETRY_MS = 5000;

/** Says why neither the document nor its saved text is shown. */
function loadFailure(isGone: boolean, refusal: SessionRefusal | null): string {
  if (isGone) return 'The text of this file could not be loaded.';
  if (refusal === 'text-missing') return MISSING_TEXT;
  return 'This file cannot be edited right now, and its text could not be loaded either. The page keeps trying.';
}

/**
 * Collaboration orchestration for the open file: the Yjs binding, the role the server gave its session,
 * the read-only fallback while there is no session, project-wide presence (feature 024), and the
 * editor props derived from the resulting collaboration mode (research D6 / EditorMode).
 */
export function useManagedCollab({
  projectId,
  selectedFile,
  contentState,
  canEdit,
  cursorLine,
  gitProgress = null,
  savedRevision = 0,
  onDocumentReplaced,
}: ManagedCollabOptions): ManagedCollab {
  // Collaboration binding for the selected file. `contentState.collab` is set by useFileSelection
  // on the collab path (a backing collaborative document); otherwise this hook stays inert.
  const currentUser = useCurrentUser();
  const collabInfo = contentState.collab;
  const { doc, awareness, connectionState, refusal, hasSynced, readOnly, endedProject: endedBySession } = useCollabDocument({
    projectId,
    yjsStateId: collabInfo?.yjsStateId ?? '',
    enabled: collabInfo != null,
    retrySignal: gitProgress,
    file: collabInfo && selectedFile ? { nodeId: selectedFile.nodeId, name: selectedFile.nodeName, collab: collabInfo } : undefined,
    user: { userId: currentUser.userId, name: currentUser.displayName, avatarKey: currentUser.avatarKey },
  });

  useReplacedDocument({
    projectId,
    nodeId: selectedFile?.nodeId,
    yjsStateId: collabInfo?.yjsStateId,
    isGone: refusal === 'file-deleted',
    onReplaced: onDocumentReplaced,
  });

  // Heard from the open file's session or from the presence room, which is joined with no file open too.
  // It is remembered here, because opening another file replaces the session that knew.
  const [endedProject, setEndedProject] = useState<EndedProject | null>(null);
  useEffect(() => {
    if (endedBySession !== null) setEndedProject(endedBySession);
  }, [endedBySession]);
  const projectEnd = [endedProject, endedBySession].find((ended) => ended?.projectId === projectId)?.end ?? null;
  const isGone = projectEnd !== null || isSessionEnd(refusal);

  // Feature 024: project-wide open-file presence for the file tree. Joins a lightweight presence
  // room to publish which file this user has open and observe which files others have open.
  const presenceByFile = useProjectPresence({
    projectId,
    enabled: projectEnd === null,
    onProjectEnd: (end) => setEndedProject({ projectId, end }),
    user: { userId: currentUser.userId, name: currentUser.displayName, avatarKey: currentUser.avatarKey },
    // "Open" means a collaborative document is open in the editor — gate on collabInfo so a selected
    // folder (or a legacy/non-collab file) is never advertised as the viewer's open file.
    openFileNodeId: collabInfo ? (selectedFile?.nodeId ?? null) : null,
    cursorLine,
  });

  const collabBinding: CollabBinding | null =
    collabInfo && doc && awareness
      ? { doc, awareness, connectionState, role: readOnly ? 'observer' : 'editor', yjsStateId: collabInfo.yjsStateId, documentId: collabInfo.documentId }
      : null;
  // Not open for editing: the server cannot be reached, or it turned the session away.
  const noSession = collabInfo != null && (connectionState === 'offline' || connectionState === 'refused');
  // The document is empty until it has synced, so it is never shown before that: an editor on it would
  // look like an empty file and take in typing that may have nowhere to go.
  const documentReady = connectionState === 'synced' || connectionState === 'reconnecting' || (noSession && hasSynced);

  // Followed only while there is no session: with one, this changes with every burst of typing.
  const keepsTyping = useUnsentState(noSession ? doc : null) !== null;

  // With no session and no synced document, the file opens read-only with the text the project holds.
  const showsSavedText = noSession && !documentReady;
  const nodeId = selectedFile?.nodeId;
  const [savedText, setSavedText] = useState<string | null>(null);
  const [savedTextFailed, setSavedTextFailed] = useState(false);
  useEffect(() => {
    setSavedText(null);
    setSavedTextFailed(false);
  }, [showsSavedText, nodeId, projectId]);
  useEffect(() => {
    if (!showsSavedText || nodeId === undefined) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    const read = (): void => {
      getDocumentContent(projectId, nodeId)
        .then((text) => {
          if (cancelled) return;
          setSavedText(text);
          setSavedTextFailed(false);
        })
        .catch(() => {
          if (cancelled) return;
          setSavedTextFailed(true);
          if (isGone) return;
          retryTimer = setTimeout(read, CONTENT_RETRY_MS);
        });
    };
    read();
    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
  }, [showsSavedText, nodeId, projectId, savedRevision, isGone]);
  const savedTextMissing = showsSavedText && savedText === null;

  // A text file without a collaborative document (GET /collab 404): it opens read-only.
  const collabUnavailable = contentState.collabUnavailable;

  // Editor props derived from the collaboration mode (research D6 / EditorMode).
  const editorCollab = documentReady ? collabBinding : null;
  // Typing is saved through the shared document alone, so an editor without one never takes any.
  const editorCanEdit = collabInfo != null && !noSession && projectEnd === null && canEdit;
  const editorContentOverride = showsSavedText ? savedText : undefined;
  // Presence can hear of the end before the editing session does.
  const sessionState = projectEnd === null ? connectionState : 'refused';
  const editorConnectionState = collabInfo ? sessionState : undefined;
  const editorContentError = savedTextMissing && savedTextFailed ? loadFailure(isGone, refusal) : null;
  const editorPending =
    (collabInfo != null && !showsSavedText && editorCollab === null) || (savedTextMissing && !savedTextFailed);

  return {
    presenceByFile,
    editorCollab,
    collabUnavailable,
    editorCanEdit,
    editorContentOverride,
    editorConnectionState,
    projectEnd,
    sessionMayWrite: collabInfo && connectionState === 'synced' ? !readOnly : null,
    // The page says that a whole project ended, never the editor's own banner.
    editorRefusal: collabInfo && projectEnd === null && !isProjectEnd(refusal) ? refusal : null,
    editorKeepsTyping: keepsTyping,
    editorContentError,
    editorPending,
  };
}
