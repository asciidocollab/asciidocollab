/**
 * @file The one way in which a control changes a theme file.
 *
 * The change goes through the editor view, as typing does, so it reaches colleagues, is saved and shows
 * in the sample by the means that are there already. A change made by code is not stopped by a read-only
 * editor, so what stops typing is checked here again.
 */

import { isolateHistory } from '@codemirror/commands';
import { Transaction, type Text } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import type * as Y from 'yjs';
import { collabUndoManager } from '@/lib/codemirror/collab-undo-manager';
import { planThemeEdit, type ThemeEdit, type ThemeEditContext, type ThemeEditRefusal } from './plan-theme-edit';

/** Why a control could not change the file. */
export type ThemeChangeRefusal =
  | ThemeEditRefusal
  /** The member may not change the file. */
  | { readonly reason: 'read-only' }
  /** The shared document is not connected, so the change could be lost. */
  | { readonly reason: 'not-connected' };

/** Whether the file now says what was asked, or why it does not. */
export type ThemeChangeResult = { readonly done: true } | { readonly refused: ThemeChangeRefusal };

/** What a change is made with. */
export interface ThemeChangeOptions extends ThemeEditContext {
  /** Whether the text is that of the live document, and not a copy shown while there is no connection. */
  readonly isLive: boolean;
  /**
   * Names one movement of the member, such as a drag or a key that is held down. Changes in a row with
   * the same one are undone together.
   */
  readonly adjustment?: symbol;
}

/** The last change of a movement, for the next one to join. */
interface Adjusted {
  readonly adjustment: symbol;
  readonly time: number;
  readonly doc: Text;
  readonly undoItem: Y.UndoManager['undoStack'][number] | undefined;
}

const lastAdjusted = new WeakMap<EditorView, Adjusted>();

/** Find the change that this one belongs to, if nothing else can be undone before it. */
function earlierOf(view: EditorView, adjustment: symbol | undefined): Adjusted | undefined {
  const earlier = lastAdjusted.get(view);
  if (earlier === undefined || earlier.adjustment !== adjustment) return undefined;
  const manager = view.state.facet(collabUndoManager);
  const isLast = manager === undefined ? view.state.doc === earlier.doc : manager.undoStack.at(-1) === earlier.undoItem && manager.redoStack.length === 0;
  return isLast ? earlier : undefined;
}

/**
 * Join a change to the last undo step. The manager does so by itself only when little time has passed,
 * and a member may hold still for longer in the middle of a drag.
 */
function joined(manager: Y.UndoManager, change: () => void): void {
  const { captureTimeout } = manager;
  manager.captureTimeout = Infinity;
  try {
    change();
  } finally {
    manager.captureTimeout = captureTimeout;
  }
}

/**
 * Change a theme file from a control.
 *
 * @param view - The editor of the file, also while it is not shown.
 * @param edit - What to change. It is planned against the text of this moment.
 * @param options - What the settings are, and whether the file can be changed.
 * @returns Whether it is done.
 */
export function applyThemeEdit(view: EditorView, edit: ThemeEdit, { isLive, adjustment, ...context }: ThemeChangeOptions): ThemeChangeResult {
  if (view.state.readOnly) return { refused: { reason: 'read-only' } };
  if (!isLive) return { refused: { reason: 'not-connected' } };
  const plan = planThemeEdit(view.state.doc.toString(), edit, context);
  if ('refused' in plan) return plan;
  if (plan.edits.length === 0) return { done: true };

  const earlier = earlierOf(view, adjustment);
  const time = earlier?.time ?? Date.now();
  const manager = view.state.facet(collabUndoManager);
  if (earlier === undefined) manager?.stopCapturing();
  const change = (): void =>
    view.dispatch({
      changes: plan.edits.map(({ from, to, insert }) => ({ from, to, insert })),
      annotations: [Transaction.time.of(time), ...(earlier === undefined ? [isolateHistory.of(adjustment === undefined ? 'full' : 'before')] : [])],
    });
  if (earlier === undefined || manager === undefined) change();
  else joined(manager, change);

  if (adjustment === undefined) {
    manager?.stopCapturing();
    lastAdjusted.delete(view);
  } else {
    lastAdjusted.set(view, { adjustment, time, doc: view.state.doc, undoItem: manager?.undoStack.at(-1) });
  }
  return { done: true };
}
