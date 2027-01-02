'use client';
import { useEffect, useRef, useState } from 'react';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import type { SelectedFileCollab } from '@/hooks/use-file-selection';
import { getCollabDocumentInfo } from '@/lib/api/collab';
import { askUntilAnswered } from '@/lib/ask-until-answered';

/** The open document, and what to do when its file has another one. */
export interface ReplacedDocumentOptions {
  /** The project the file is in. */
  projectId: string;
  /** The open file, if any. */
  nodeId: string | undefined;
  /** The shared state that is open for it; undefined for a file without one. */
  yjsStateId: string | undefined;
  /** Whether the editing session ended because its document is gone. */
  isGone: boolean;
  /**
   * Opens the file again.
   *
   * @param found - The shared document it has now.
   */
  onReplaced: (found: SelectedFileCollab) => void;
}

/**
 * Finds out when the open file has been given another shared document, as the files of the demo project are when an
 * upgrade rebuilds it. The old one is gone for good, so the file has to be opened again to show the new text.
 *
 * It looks when the document is gone, and when the connection to the API is back: after a restart of the API alone, the
 * collaboration server may keep the old document open for a while. A look without an answer is repeated as long as the
 * same document is open, a refused one too, since a proxy may refuse it while the API restarts.
 *
 * @param options - The open document, and what opens its file again.
 */
export function useReplacedDocument(options: ReplacedDocumentOptions): void {
  const { projectId, nodeId, yjsStateId, isGone } = options;
  const onReplaced = useRef(options.onReplaced);
  onReplaced.current = options.onReplaced;
  // The document that was open when the connection came back last; a new object each time, so that it is looked up again.
  const [connected, setConnected] = useState<{ yjsStateId: string | undefined }>();

  useFileTreeEvents(projectId, { onConnected: () => setConnected({ yjsStateId }) });
  // Both `isGone` and `connected` start a look of their own: the document may go long after the connection came back.
  useEffect(() => {
    const isAsked = isGone || connected?.yjsStateId === yjsStateId;
    if (nodeId === undefined || yjsStateId === undefined || !isAsked) return;
    return askUntilAnswered(
      () => getCollabDocumentInfo(projectId, nodeId),
      (found) => {
        if (found !== null && found.yjsStateId !== yjsStateId) onReplaced.current(found);
      },
    );
  }, [projectId, nodeId, yjsStateId, isGone, connected]);
}
