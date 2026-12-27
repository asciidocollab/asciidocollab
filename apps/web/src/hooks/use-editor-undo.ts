'use client';

import { useEffect, useState } from 'react';
import { redo, redoDepth, undo, undoDepth } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { collabUndoManager } from '@/lib/codemirror/collab-undo-manager';

/** Undo and redo as buttons need them. */
export interface EditorUndo {
  /** Whether the member has a change to take back. */
  readonly canUndo: boolean;
  /** Whether a change that was taken back can be made again. */
  readonly canRedo: boolean;
  /** Takes back the member's last change. */
  undo: () => void;
  /** Makes the change again that was taken back last. */
  redo: () => void;
}

/** The changes that can wait in either direction. */
const HISTORY_EVENTS = ['stack-item-added', 'stack-item-popped', 'stack-cleared'] as const;

/**
 * Undo and redo for buttons outside an editor's text, with the same history as the keyboard. In a shared
 * document that is the member's own changes and nobody else's.
 *
 * @param view - The editor, or null before it exists.
 * @param text - Its text. The history is looked at again for each change of it.
 * @returns What is possible now, and the two actions.
 */
export function useEditorUndo(view: EditorView | null, text: string): EditorUndo {
  const manager = view?.state.facet(collabUndoManager);
  const [, look] = useState<object>();
  // The shared history gets a change after the text has it, and no change of the text follows.
  useEffect(() => {
    if (manager === undefined) return;
    const onHistory = () => look({});
    for (const name of HISTORY_EVENTS) manager.on(name, onHistory);
    return () => {
      for (const name of HISTORY_EVENTS) manager.off(name, onHistory);
    };
  }, [manager]);
  void text;
  if (view === null) return { canUndo: false, canRedo: false, undo: () => {}, redo: () => {} };
  if (manager !== undefined) return { canUndo: manager.undoStack.length > 0, canRedo: manager.redoStack.length > 0, undo: () => manager.undo(), redo: () => manager.redo() };
  return { canUndo: undoDepth(view.state) > 0, canRedo: redoDepth(view.state) > 0, undo: () => undo(view), redo: () => redo(view) };
}
