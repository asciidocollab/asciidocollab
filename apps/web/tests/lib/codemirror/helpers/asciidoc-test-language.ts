import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import { ensureSyntaxTree, type LanguageSupport } from '@codemirror/language';
import { asciidoc } from '@/lib/codemirror/asciidoc-language';

/** The AsciiDoc language of the editor, for states and views in tests. */
export const asciidocTestLanguage: LanguageSupport = asciidoc();

/**
 * An editor state holding `source` with its syntax tree fully parsed. A `‸` in `source` marks the cursor; two mark a
 * selection from the first to the second.
 */
export function asciidocState(source: string, extensions: Extension = []): EditorState {
  const marks = [...source.matchAll(/‸/g)].map((match) => match.index);
  const text = source.replaceAll('‸', '');
  const [anchor = 0, head = anchor] = marks.map((index, order) => index - order);
  const state = EditorState.create({
    doc: text,
    selection: EditorSelection.single(anchor, head),
    extensions: [asciidocTestLanguage, extensions],
  });
  ensureSyntaxTree(state, text.length, 5000);
  return state;
}
