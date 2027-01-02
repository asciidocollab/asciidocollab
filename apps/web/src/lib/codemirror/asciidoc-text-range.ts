import { ensureSyntaxTree } from '@codemirror/language';
import type { EditorState } from '@codemirror/state';
import type { SyntaxNode } from '@lezer/common';
import { dataCellTextRange } from './asciidoc-data-table';
import { isQuotedDataCell, type TextBounds } from './asciidoc-inline-nesting';

/** The blocks whose text holds styles: a paragraph, an item, a title, the author line, a table cell. */
const TEXT_BLOCK_RE =
  /^(?:Paragraph|QuoteParagraph|Admonition\w*Paragraph|\w+ListItem|Check\w+Item|DescriptionList|DocumentTitle|Heading\d|BlockTitle|(?:Author|Revision)Line|\w*Cell)$/;

/** The cells that hold blocks with texts of their own. In a table of delimited data those blocks are a tree of their own. */
const CELL_WITH_BLOCKS = 'AsciidocTableCell';
const DATA_CELL_WITH_BLOCKS = 'AsciidocDataCell';

/** The cell of a table of delimited data. */
const DATA_CELL_RE = /DataCell$/;

/** What stands in front of the text of a block: the marker of an item or a cell, the label of an admonition. */
const MARKER_RE = /(?:Mark|Pfx)$/;

/** The marker of a section title or of a block title, which is no node of its own. */
const TITLE_MARKER_RE = /^(?:[=#]{1,6}[ \t]+|\.)/;

/** Nodes that start with such a marker. */
const TITLE_RE = /^(?:DocumentTitle|Heading\d|BlockTitle)$/;

/** What ends the term of a description list. */
const TERM_END_RE = /(?::{2,4}|;;)[ \t]*$/;

/** What stands between the texts of a block, and is no text itself. */
const BETWEEN_TEXTS_RE =
  /^(?:DescTerm|ListContinuation|AttachedContinuation|SetextUnderline|CommentLine|Conditional|AttributeEntry|BlockAttributeLine|BlockMacro|\w+Block)$/;

/** Empty lines, which end every style. */
const EMPTY_LINES_RE = /\n(?:[ \t]*\n)+/g;

/** The texts between the empty lines of `[from, to)`, without blanks at their ends. */
function* betweenEmptyLines(state: EditorState, from: number, to: number): Generator<TextBounds> {
  const source = state.sliceDoc(from, Math.max(from, to));
  let start = 0;
  for (const end of [...[...source.matchAll(EMPTY_LINES_RE)].map(({ index }) => index), source.length]) {
    const text = source.slice(start, end);
    const first = from + end - text.trimStart().length;
    if (text.trim() !== '') yield { from: first, to: first + text.trim().length };
    start = end;
  }
}

/** The texts of a paragraph, an item, a title or a cell, and those of the blocks in it that `range` touches. */
function* textsOfBlock(state: EditorState, block: SyntaxNode, range: TextBounds): Generator<TextBounds> {
  if (DATA_CELL_RE.test(block.name)) {
    const text = dataCellTextRange(state.sliceDoc(block.from, block.to), isQuotedDataCell(block));
    if (text !== null) yield* betweenEmptyLines(state, block.from + text.from, block.from + text.to);
    return;
  }
  const marker = TITLE_RE.test(block.name) ? TITLE_MARKER_RE.exec(state.sliceDoc(block.from, block.to)) : null;
  let start = block.from + (marker?.[0].length ?? 0);
  for (let child = block.firstChild; child !== null; child = child.nextSibling) {
    const isMarker = child.from === block.from && MARKER_RE.test(child.name);
    if (!isMarker && !BETWEEN_TEXTS_RE.test(child.name)) continue;
    yield* betweenEmptyLines(state, start, child.from);
    yield* child.name === 'DescTerm'
      ? betweenEmptyLines(state, child.from, child.from + state.sliceDoc(child.from, child.to).replace(TERM_END_RE, '').length)
      : textsIn(state, child, range);
    start = child.to;
  }
  yield* betweenEmptyLines(state, start, block.to);
}

/** The blocks in an AsciiDoc cell of a table of delimited data. */
function blocksOfDataCell(state: EditorState, cell: SyntaxNode): SyntaxNode | null {
  const text = dataCellTextRange(state.sliceDoc(cell.from, cell.to), isQuotedDataCell(cell));
  return text && cell.enter(cell.from + text.from, 1);
}

/** The texts in `node` that `range` touches. */
function* textsIn(state: EditorState, node: SyntaxNode, range: TextBounds): Generator<TextBounds> {
  for (let child = node.childAfter(range.from - 1); child !== null && child.from <= range.to; child = child.nextSibling) {
    const blocks = child.name === DATA_CELL_WITH_BLOCKS ? blocksOfDataCell(state, child) : child;
    if (blocks !== child || !TEXT_BLOCK_RE.test(child.name) || child.name === CELL_WITH_BLOCKS) {
      if (blocks !== null) yield* textsIn(state, blocks, range);
      continue;
    }
    for (const text of textsOfBlock(state, child, range)) {
      if (text.from <= range.to && range.from <= text.to) yield text;
    }
  }
}

/**
 * The texts that a selection touches: that of a paragraph, an item, a title, a term or a table cell, as the tree has them.
 * Markers, labels and quotes around a cell are no part of them, and what looks like a marker inside one is text.
 *
 * @param state - Editor state asked.
 * @param selected - The selection, or a cursor.
 * @returns Where the texts are, in order; none as long as the document is not read up to there.
 */
export function textsAround(state: EditorState, selected: TextBounds): TextBounds[] {
  // A tree that ends at the cursor knows only the first half of what is around it.
  const tree = ensureSyntaxTree(state, state.doc.lineAt(selected.to).to);
  return tree === null ? [] : [...textsIn(state, tree.topNode, selected)];
}

/**
 * The text that a selection is in.
 *
 * @param state - Editor state asked.
 * @param selected - The selection, or a cursor.
 * @returns Where it is, from the first to the last when the selection is in several; `null` when it goes beyond them.
 */
export function textAround(state: EditorState, selected: TextBounds): TextBounds | null {
  const texts = textsAround(state, selected);
  const from = texts.at(0)?.from ?? Number.POSITIVE_INFINITY;
  const to = texts.at(-1)?.to ?? from;
  return from <= selected.from && selected.to <= to ? { from, to } : null;
}
