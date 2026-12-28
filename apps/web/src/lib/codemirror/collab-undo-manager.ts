import { Facet } from '@codemirror/state';
import type * as Y from 'yjs';

/**
 * The undo manager of a shared document, for code that has to decide where one undo step ends.
 *
 * The binding to the shared document has it too, but keeps it to itself. Without a shared document this
 * is `undefined`, and the editor's own history is in use.
 */
export const collabUndoManager = Facet.define<Y.UndoManager, Y.UndoManager | undefined>({ combine: (managers) => managers.at(0) });
