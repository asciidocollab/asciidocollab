import { Facet, type Extension } from '@codemirror/state';
import { ViewPlugin } from '@codemirror/view';
import type * as Y from 'yjs';

/**
 * Tells, while the editor takes a change, whether it was made elsewhere: by somebody else, in another window, or by the
 * server. Undoing a change of one's own is a change made here. Without a shared document all changes are.
 */
export const isChangeOfOthers = Facet.define<() => boolean, () => boolean>({ combine: (values) => values.at(0) ?? (() => false) });

/**
 * Lets the editor tell its own changes from those that come with the shared document. The binding to that document
 * dispatches the changes of others while the document calls its observers.
 *
 * @param ydoc - The shared document.
 * @param undoManager - What undoes the changes made here.
 * @returns What {@link isChangeOfOthers} asks.
 */
export function changesOfOthers(ydoc: Y.Doc, undoManager: Y.UndoManager): Extension {
  let isOthers = false;
  const start = ({ origin }: Y.Transaction): void => {
    isOthers = origin !== undoManager;
  };
  const end = (): void => {
    isOthers = false;
  };
  return [
    isChangeOfOthers.of(() => isOthers),
    ViewPlugin.define(() => {
      ydoc.on('beforeObserverCalls', start);
      ydoc.on('afterTransaction', end);
      return {
        destroy: () => {
          ydoc.off('beforeObserverCalls', start);
          ydoc.off('afterTransaction', end);
        },
      };
    }),
  ];
}
