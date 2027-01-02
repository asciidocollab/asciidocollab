import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { Command } from '@codemirror/view';
import { ensureSyntaxTree, language } from '@codemirror/language';
import type { Parser, SyntaxNode, Tree } from '@lezer/common';
import { pairedStyle, readingInside, readInline, type InlineReading } from './asciidoc-inline-reading';
import { textAround, textsAround } from './asciidoc-text-range';
import { showEditorNotice } from './editor-notice';
import { enclosingBlock, isVerbatimAt } from './asciidoc-verbatim';

/** The six inline styles the toolbar can apply and remove. */
export type InlineFormat = 'bold' | 'italic' | 'monospace' | 'highlight' | 'subscript' | 'superscript';

/** Where a style's markup sits in the document: its outer bounds and how many mark characters open and close it. */
export interface InlineSpan {
  /** Document position of the opening mark. */
  from: number;
  /** Document position just after the closing mark. */
  to: number;
  /** Characters in each of the opening and closing marks: 1 constrained, 2 unconstrained. */
  markerLength: number;
  /** Characters of opening markup, a role in front of the marks included (`[.role]*`); the marks alone when absent. */
  openLength?: number;
}

interface FormatSpec {
  mark: string;
  placeholder: string;
  // Whether the grammar reads the doubled (unconstrained) form as one node; otherwise only the inner single form is
  // a node and the doubling is recognised around it.
  doubledNode: boolean;
}

const FORMATS: Readonly<Record<InlineFormat, FormatSpec>> = {
  bold: { mark: '*', placeholder: 'bold', doubledNode: true },
  italic: { mark: '_', placeholder: 'italic', doubledNode: true },
  monospace: { mark: '`', placeholder: 'code', doubledNode: true },
  highlight: { mark: '#', placeholder: 'highlight', doubledNode: true },
  subscript: { mark: '~', placeholder: 'sub', doubledNode: false },
  superscript: { mark: '^', placeholder: 'sup', doubledNode: false },
};

const FORMAT_OF_NODE: Readonly<Record<string, InlineFormat>> = {
  Bold: 'bold',
  Italic: 'italic',
  Monospace: 'monospace',
  Highlight: 'highlight',
  Subscript: 'subscript',
  Superscript: 'superscript',
};

/**
 * `selected` (or `placeholder` when nothing is selected) wrapped in `mark`, with the inner text's bounds in the result.
 *
 * @param selected - Text being wrapped.
 * @param mark - Mark written on both sides.
 * @param placeholder - Text wrapped instead when `selected` is empty.
 * @returns The text to insert and where its inner text starts and ends.
 */
export function wrapWith(selected: string, mark: string, placeholder = ''): { insert: string; innerFrom: number; innerTo: number } {
  const inner = selected === '' ? placeholder : selected;
  return { insert: `${mark}${inner}${mark}`, innerFrom: mark.length, innerTo: mark.length + inner.length };
}

/** STEM content is maths, not prose: inline styles do not apply there either. */
const STEM_BLOCK: ReadonlySet<string> = new Set(['StemBlock']);

/**
 * `[.role]#text#` or `[#id]#text#`: the grammar's node for `#` marks with an attribute list in front. Asciidoctor renders
 * it as a span carrying the role or id, not a `<mark>`, so it is no highlight; the styles written inside it still count.
 */
const ROLE_SPAN_NODE = 'RoleSpan';

/** A role at the end of a text. */
const ROLE_BEFORE_RE = /(?<!\\)\[[^[\]]+\]$/;

/** How long a press of a button waits for the document to be read up to the selected text, in milliseconds. */
const PRESS_WAITS = 500;

/** Said when that was not enough. */
const UNREAD_MESSAGE = 'The editor is still reading this document. Please try again in a moment.';

/** A cell of a table whose cells a `|` starts, and a line with the start of one. */
const TABLE_CELL_RE = /TableCell$/;
const CELL_START_RE = /(?<!\\)\|/;

/** The mark of any style. */
const MARK_RE = /[*_`#~^]/;

/** The length of a role that ends at `end`. The brackets of a link or another macro (`link:a[b]`) are none. */
function roleLengthBefore({ text, tree }: InlineReading, end: number): number {
  const isMacro = tree.resolveInner(end, -1).to === end;
  return isMacro ? 0 : ROLE_BEFORE_RE.exec(text.slice(0, end))?.[0].length ?? 0;
}

/** The styled text that the grammar found in `[from, to)` of a text, with the marks it is written with. */
function styleSpan(reading: InlineReading, from: number, to: number, format: InlineFormat): InlineSpan {
  const { text } = reading;
  const { mark, doubledNode } = FORMATS[format];
  // A role in front of the marks (`[.role]*bold*`) is part of the span's opening markup.
  if (text[from] === '[') {
    const role = text.indexOf(']', from) + 1 - from;
    const markerLength = text[from + role + 1] === mark && text[to - 2] === mark ? 2 : 1;
    return { from, to, markerLength, openLength: role + markerLength };
  }
  const doubled = mark.repeat(2);
  if (doubledNode) {
    const isDoubled = to - from >= 4 && text.startsWith(doubled, from) && text.slice(to - 2, to) === doubled;
    return { from, to, markerLength: isDoubled ? 2 : 1 };
  }
  const markerLength = text[from - 1] === mark && text[to] === mark ? 2 : 1;
  const open = from - markerLength + 1;
  // The node of these two begins at the mark, also behind a role. A role that stands before another style as well stays with that.
  const isAroundStyle = MARK_RE.test(text.charAt(open + markerLength));
  const role = isAroundStyle ? 0 : roleLengthBefore(reading, open);
  return { from: open - role, to: to + markerLength - 1, markerLength, openLength: role + markerLength };
}

/**
 * Adds the styles around `[from, to]` to `found`, the innermost last.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param reading - The text on the line, or the text inside one of its nodes.
 * @param from - Start of the selection.
 * @param to - End of the selection.
 * @param found - The styles found so far, with their places in the document.
 */
function addStylesAround(parser: Parser, reading: InlineReading, from: number, to: number, found: Map<InlineFormat, InlineSpan>): void {
  const { base, tree } = reading;
  const visit = (inside: InlineReading | null): void => {
    if (inside !== null && inside.base <= from && to <= inside.base + inside.text.length) addStylesAround(parser, inside, from, to, found);
  };
  tree.iterate({
    from: from - base,
    to: to - base,
    enter(node) {
      const format = FORMAT_OF_NODE[node.name];
      if (format === undefined) {
        visit(readingInside(reading, node));
        return;
      }
      const span = styleSpan(reading, node.from, node.to, format);
      const contentFrom = base + span.from + (span.openLength ?? span.markerLength);
      const contentTo = base + span.to - span.markerLength;
      // Inside means within the marks, or a selection of exactly the styled text marks included.
      const isCovered = (from === base + span.from || from === contentFrom - span.markerLength) && to === base + span.to;
      if (!isCovered && (contentFrom > from || to > contentTo)) return;
      const { range, crossed } = pairedStyle(parser, reading, node);
      const paired = styleSpan(reading, range.from, range.to, format);
      found.set(format, { ...paired, from: base + paired.from, to: base + paired.to });
      const inside = readingInside(reading, node);
      // In `_*word*_` the stars are text to Asciidoctor. The button writes them so, and has to take them away again.
      visit(inside !== null && format === 'italic' ? readInline(parser, inside.text, inside.base) : inside);
      visit(crossed);
    },
  });
}

/** Whether `[from, to]` meets a role span, its edges included, in `reading` or in the text inside its nodes. */
function meetsRoleSpan(reading: InlineReading, from: number, to: number): boolean {
  let isMet = false;
  reading.tree.iterate({
    from: from - reading.base,
    to: to - reading.base,
    enter(node) {
      const inside = readingInside(reading, node);
      isMet ||= node.name === ROLE_SPAN_NODE || (inside !== null && meetsRoleSpan(inside, from, to));
      return !isMet;
    },
  });
  return isMet;
}

/**
 * Whether the main selection meets a role span in any text it touches, or on its lines where the tree has no text.
 *
 * @param state - Editor state asked.
 * @param parser - The document's AsciiDoc parser.
 * @returns `true` when a role span is touched anywhere.
 */
function selectionMeetsRoleSpan(state: EditorState, parser: Parser): boolean {
  const { from, to } = state.selection.main;
  const texts = textsAround(state, { from, to });
  // A listing may have its marks read as well (`subs="+quotes"`), and so may an attribute that is used in a text.
  const read = texts.length > 0 ? texts : [{ from: state.doc.lineAt(from).from, to: state.doc.lineAt(to).to }];
  return read.some((text) => meetsRoleSpan(readInline(parser, state.sliceDoc(text.from, text.to), text.from), from, to));
}

/**
 * Every inline style the main selection lies wholly inside, with the span of each.
 *
 * Only the text on the selection's line is parsed, on its own, with the document's AsciiDoc parser, so styles on further
 * lines, in block bodies, titles and table cells are found by the same rules the highlighter uses. Nothing is found inside
 * listing, literal, passthrough, comment or STEM blocks.
 * Limit: a style crossing a line break is not found; toggling there wraps, as before. A multi-line parse would
 * lift that.
 *
 * @param state - Editor state asked.
 * @returns The styles found, each with its span; empty when there is no parser or none applies.
 */
function activeInlineFormatSpans(state: EditorState): Map<InlineFormat, InlineSpan> {
  const found = new Map<InlineFormat, InlineSpan>();
  const parser = state.facet(language)?.parser;
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  // Without the tree up to here nothing is known. It is asked for once, as each time takes a while.
  if (parser === undefined || to > line.to || ensureSyntaxTree(state, line.to) === null) return found;
  if (isVerbatimAt(state, from) || enclosingBlock(state, from, STEM_BLOCK)) return found;
  const text = textAround(state, { from, to });
  if (text === null) return found;
  const start = Math.max(text.from, line.from);
  addStylesAround(parser, readInline(parser, state.sliceDoc(start, Math.min(text.to, line.to)), start), from, to, found);
  return found;
}

/**
 * The inline styles the main selection lies wholly inside.
 *
 * @param state - Editor state asked.
 * @returns The styles, for the toolbar's pressed states.
 */
export function activeInlineFormats(state: EditorState): ReadonlySet<InlineFormat> {
  return new Set(activeInlineFormatSpans(state).keys());
}

/**
 * The span of `format` around the main selection, if the selection lies wholly inside one.
 *
 * @param state - Editor state asked.
 * @param format - Style looked for.
 * @returns The span, or `null` when the selection is not inside that style.
 */
export function inlineFormatAt(state: EditorState, format: InlineFormat): InlineSpan | null {
  return activeInlineFormatSpans(state).get(format) ?? null;
}

/** Whether `position` is in a table cell, in the blocks that one holds too. */
function isInTableCell(tree: Tree, position: number): boolean {
  let node: SyntaxNode | null = tree.resolveInner(position, -1);
  while (node !== null && !TABLE_CELL_RE.test(node.name)) node = node.parent;
  return node !== null;
}

/**
 * Reads the document up to the end of the selected text, which a role span may go on to: up to a blank line, or in a table
 * up to the line with the next cell. A table may have no blank line for thousands of rows.
 *
 * @param state - Editor state read.
 * @returns Whether it is read now; `false` when that takes too long.
 */
function readSelectedText(state: EditorState): boolean {
  const { doc, selection: { main: { to } } } = state;
  let line = doc.lineAt(to);
  const tree = ensureSyntaxTree(state, line.to, PRESS_WAITS);
  if (tree === null) return false;
  const isInCell = isInTableCell(tree, to);
  while (line.text.trim() !== '' && line.number < doc.lines) {
    line = doc.line(line.number + 1);
    if (isInCell && CELL_START_RE.test(line.text)) break;
  }
  return ensureSyntaxTree(state, line.to, PRESS_WAITS) !== null;
}

/**
 * The change that toggles `format` at the main selection: inside the style it removes the opening and closing marks,
 * keeping the cursor or selection on the same text; elsewhere it wraps the selection, or a selected placeholder, in
 * the marks.
 *
 * No highlight is written where the selection touches a role span (`[.role]#text#`): a `#` there pairs with the span's
 * own marks, and a `##` with any other `##` on the line, so the span would break. Nothing changes instead; a highlight
 * already inside one is still removed.
 *
 * @param state - Editor state the change applies to.
 * @param format - Style toggled.
 * @returns The transaction to dispatch, or `null` when the style cannot be written there, or the document is not read up to there.
 */
export function toggleInlineFormatChange(state: EditorState, format: InlineFormat): TransactionSpec | null {
  const parser = state.facet(language)?.parser;
  if (parser !== undefined && !readSelectedText(state)) return null;
  const span = inlineFormatAt(state, format);
  if (span !== null) {
    return {
      changes: [
        { from: span.from, to: span.from + (span.openLength ?? span.markerLength) },
        { from: span.to - span.markerLength, to: span.to },
      ],
    };
  }
  if (format === 'highlight' && parser !== undefined && selectionMeetsRoleSpan(state, parser)) return null;
  const { mark, placeholder } = FORMATS[format];
  const { from, to } = state.selection.main;
  const { insert, innerFrom, innerTo } = wrapWith(state.sliceDoc(from, to), mark, placeholder);
  return { changes: { from, to, insert }, selection: { anchor: from + innerFrom, head: from + innerTo } };
}

/**
 * A command toggling `format`, for key bindings and the toolbar alike.
 *
 * @param format - Style toggled.
 * @returns The command; it handles the key unless the editor is read-only or the style cannot be written there, where
 * it changes nothing. It changes nothing either where the document is not read yet, and says so.
 */
export function toggleInlineFormat(format: InlineFormat): Command {
  return (view) => {
    if (view.state.readOnly) return false;
    if (view.state.facet(language) !== null && !readSelectedText(view.state)) {
      showEditorNotice(view, view.state.selection.main.head, UNREAD_MESSAGE);
      return true;
    }
    const change = toggleInlineFormatChange(view.state, format);
    if (change === null) return false;
    view.dispatch(change);
    return true;
  };
}
