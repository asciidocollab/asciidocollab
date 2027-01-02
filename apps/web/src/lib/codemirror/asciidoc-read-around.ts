import { ensureSyntaxTree, language } from '@codemirror/language';
import { EditorState, type Text } from '@codemirror/state';
import { setextTitleLevel } from '@asciidocollab/asciidoc-core';

/** A text that is read, with the selection in it. */
export interface ReadText {
  /** The document, or a part of it as a document of its own. */
  state: EditorState;
  /** Where that starts in the document. */
  start: number;
}

/** How many characters above the selection are read at most, and of the selection: that many take less than a tenth of a second. */
const MOST_READ = 50_000;

/** How many lines below the selection are read at most. A table or a list may have no blank line for thousands. */
const MOST_LINES_BELOW = 50;

/** How long reading a part on its own may take, in milliseconds. */
const PART_READ_IN = 1000;

/** The title of a section. */
const TITLE_RE = /^={2,6}[ \t]+\S/;

/** What opens a listing, a comment or a table, and closes it again; of a Markdown fence, without the language behind it. */
const FENCE_RE = /^(?:([-.+/])\1{3,}$|[|,:]={3,}$|```(?=[^`]*$))/;

/**
 * Where to start reading for `position`: at the title of its section, as no block goes on over one. In a section that is too
 * long, at the farthest line below a blank one or below a listing, or at the farthest line when there is none. In a listing, a
 * comment or a table, neither a title nor a blank line counts.
 */
function startAbove(text: Text, position: number): number {
  const earliest = position - MOST_READ;
  let title = 0;
  let block: number | null = null;
  let farthest: number | null = null;
  let fence: string | null = null;
  // The line above; a blank one as well where a listing ends.
  let above = '';
  let from = 0;
  for (const source of text.iterLines()) {
    if (from > position) break;
    const line = source.trimEnd();
    if (from >= earliest) {
      farthest ??= from;
      if (fence === null && above === '') block ??= from;
    }
    const isClosing = line === fence;
    if (isClosing) {
      fence = null;
    } else if (fence === null && TITLE_RE.test(line)) {
      title = from;
    } else if (fence === null) {
      const opening: string | undefined = FENCE_RE.exec(line)?.[0];
      // `-----` below a title of that length underlines it.
      if (opening !== undefined && setextTitleLevel(above, line) === null) fence = opening;
    }
    above = isClosing ? '' : line;
    from += source.length + 1;
  }
  return title >= earliest ? title : block ?? farthest ?? text.lineAt(position).from;
}

/** The end of the paragraph at `position`. */
function endBelow(text: Text, position: number): number {
  let line = text.lineAt(position);
  const last = Math.min(text.lines, line.number + MOST_LINES_BELOW);
  while (line.number < last && line.text.trim() !== '') line = text.line(line.number + 1);
  return line.to;
}

/**
 * The text around the main selection, read.
 *
 * Every edit throws away what is read of a very large document behind it, so far down in one the tree may not get there for
 * as long as somebody writes. The section is then read on its own, from its title to the end of the paragraph.
 *
 * @param state - Editor state with the selection.
 * @returns The document when it is read up to there, or the selection too long to read it alone; or else that part of it.
 */
export function readAroundSelection(state: EditorState): ReadText {
  const { doc, selection: { main } } = state;
  const source = state.facet(language);
  const isTooLong = main.to - main.from > MOST_READ;
  if (source === null || isTooLong || ensureSyntaxTree(state, doc.lineAt(main.to).to) !== null) return { state, start: 0 };
  const start = startAbove(doc, main.from);
  const alone = EditorState.create({
    doc: doc.slice(start, endBelow(doc, main.to)),
    selection: { anchor: main.anchor - start, head: main.head - start },
    extensions: language.of(source),
  });
  ensureSyntaxTree(alone, alone.doc.length, PART_READ_IN);
  return { state: alone, start };
}
