import { StateEffect, StateField, type Extension } from '@codemirror/state';
import { showTooltip, type EditorView, type Tooltip } from '@codemirror/view';

/** Shows a note in the editor. */
const setNotice = StateEffect.define<Tooltip>();

/** The note at a place in the text that says why something was not done; it goes away with the next edit or caret move. */
const noticeField = StateField.define<Tooltip | null>({
  create: () => null,
  update(notice, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(setNotice)) return effect.value;
    }
    return transaction.docChanged || transaction.selection !== undefined ? null : notice;
  },
  provide: (field) => showTooltip.from(field),
});

/** What an editor needs to show notes. */
export const editorNotices: Extension = noticeField;

/**
 * Renders a small tooltip DOM node carrying the given text, applying the shared affordance styling.
 *
 * @param text - The tooltip text content.
 * @returns A tooltip view exposing the styled DOM node.
 */
export function noticeView(text: string): { dom: HTMLElement } {
  const dom = document.createElement('div');
  dom.textContent = text;
  dom.style.padding = '2px 6px';
  dom.style.fontSize = '12px';
  return { dom };
}

/**
 * Says at a place in the text why something was not done there.
 *
 * @param view - The editor, which has {@link editorNotices}.
 * @param pos - The place.
 * @param message - What to say.
 */
export function showEditorNotice(view: EditorView, pos: number, message: string): void {
  const create = (): { dom: HTMLElement } => {
    const notice = noticeView(message);
    notice.dom.setAttribute('role', 'status');
    return notice;
  };
  view.dispatch({ effects: setNotice.of({ pos, above: true, create }) });
}
