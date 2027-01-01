import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { Command } from '@codemirror/view';
import { language } from '@codemirror/language';
import type { Parser, Tree } from '@lezer/common';
import { inlineTextRange } from './asciidoc-inline-nesting';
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
 * Line starts that are not inline text: indentation, a section marker, a block-title dot, or a list marker (with a
 * checkbox). They are stripped so the rest parses as a plain paragraph line, where the grammar reads inline styles.
 * Indentation goes too: an indented line read alone is a literal paragraph, while the positions where one really is
 * verbatim are refused before this.
 */
const LINE_PREFIX = /^[ \t]*(?:(?:={1,6}|#{1,6})[ \t]+|\.(?=[^.\s])|(?:\*{1,5}|-|\.{1,5}|\d+\.)[ \t]+(?:\[[ xX*]\][ \t]+)?)?/;

/**
 * `[.role]#text#` or `[#id]#text#`: the grammar's node for `#` marks with an attribute list in front. Asciidoctor renders
 * it as a span carrying the role or id, not a `<mark>`, so it is no highlight; the styles written inside it still count.
 */
const ROLE_SPAN_NODE = 'RoleSpan';

/**
 * Put in front of a style's content when it is read again on its own, so it parses as inline text, never as a line
 * start (`// x` a comment, `= x` a heading). A word and a space: a mark after it meets the same boundary rules as after
 * the enclosing style's mark.
 */
const INLINE_LEAD = 'x ';

/** The styled text that the grammar found in `[from, to)` of `text`, with the marks it is written with. */
function styleSpan(text: string, from: number, to: number, format: InlineFormat): InlineSpan {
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
  const isDoubled = text[from - 1] === mark && text[to] === mark;
  return isDoubled ? { from: from - 1, to: to + 1, markerLength: 2 } : { from, to, markerLength: 1 };
}

/** The marks of a style, and the role in front of them; the backticks of curved quotes are none. */
const STYLE_MARKUP_RE = /(?<!\w)\[[^[\]]+\](?=#)|[*_#~^]|(?<!["'])`(?!["'])/g;

/** Letters in place of `text`, as many as it has characters. */
function blank(text: string): string {
  return 'x'.repeat(text.length);
}

/**
 * Parses a line so that no style begins outside the words of a link, or the like, and ends in them.
 *
 * In `*see link:x[a *bold* c] now*` Asciidoctor takes the first two marks for a pair, and so does the grammar. Removing
 * those two would leave half of each style behind. So the links are looked for with all marks blanked out, and the styles
 * with the words of the links blanked out, which are read on their own.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param text - The line.
 * @returns Its tree; the positions are those of `text`.
 */
function parseInPairs(parser: Parser, text: string): Tree {
  let read = text;
  parser.parse(text.replaceAll(STYLE_MARKUP_RE, blank)).iterate({
    enter(node) {
      const words = inlineTextRange(node.name, text.slice(node.from, node.to));
      if (words === null) return;
      const from = node.from + words.from;
      const to = node.from + words.to;
      read = read.slice(0, from) + blank(text.slice(from, to)) + read.slice(to);
    },
  });
  return parser.parse(read);
}

/**
 * The style spans of `line` containing `[lineFrom, lineTo]` (relative to `line`), shifted by `lineBase`, innermost
 * last, added to `found`. `nested` marks a style's content rather than a line, which is read as inline text.
 */
function spansIn(
  parser: Parser, line: string, lineBase: number, lineFrom: number, lineTo: number, found: Map<InlineFormat, InlineSpan>, nested = false,
): void {
  const lead = nested ? INLINE_LEAD.length : 0;
  const text = nested ? INLINE_LEAD + line : line;
  const base = lineBase - lead;
  const from = lineFrom + lead;
  const to = lineTo + lead;
  const inner: Array<[number, number]> = [];
  parseInPairs(parser, text).iterate({
    enter(node) {
      const format = FORMAT_OF_NODE[node.name];
      if (format === undefined) {
        // The text of a role span, and the words of a link and the like, hold styles of their own.
        const words = inlineTextRange(node.name, text.slice(node.from, node.to));
        if (words !== null && node.from + words.from <= from && to <= node.from + words.to) inner.push([node.from + words.from, node.from + words.to]);
        return;
      }
      const span = styleSpan(text, node.from, node.to, format);
      const contentFrom = span.from + (span.openLength ?? span.markerLength);
      const contentTo = span.to - span.markerLength;
      // Inside means within the marks, or a selection of exactly the styled text marks included.
      const isCovered = from === span.from && to === span.to;
      if (!isCovered && (contentFrom > from || to > contentTo)) return;
      found.set(format, { ...span, from: base + span.from, to: base + span.to });
      inner.push([contentFrom, contentTo]);
    },
  });
  // A style written inside another is one opaque token to the grammar, so its content is read again on its own.
  for (const [start, end] of inner) spansIn(parser, text.slice(start, end), base + start, from - start, to - start, found, true);
}

/**
 * Whether `[from, to]` (relative to `text`) meets a role span, its edges included, in `text` or in the content of a
 * style the range meets, which the grammar reads as one opaque token.
 */
function meetsRoleSpan(parser: Parser, line: string, lineFrom: number, lineTo: number, nested: boolean): boolean {
  const lead = nested ? INLINE_LEAD.length : 0;
  const text = nested ? INLINE_LEAD + line : line;
  const from = lineFrom + lead;
  const to = lineTo + lead;
  let met = false;
  const inner: Array<[number, number]> = [];
  parseInPairs(parser, text).iterate({
    enter(node) {
      if (met) return false;
      const range = inlineTextRange(node.name, text.slice(node.from, node.to));
      if (range === null || from > node.to || to < node.from) return;
      if (node.name === ROLE_SPAN_NODE) {
        met = true;
        return false;
      }
      inner.push([node.from + range.from, node.from + range.to]);
    },
  });
  return met || inner.some(([start, end]) => end > start && meetsRoleSpan(parser, text.slice(start, end), from - start, to - start, true));
}

/**
 * Whether the main selection meets a role span on any line it covers, a list or heading marker it starts in included.
 *
 * @param state - Editor state asked.
 * @param parser - The document's AsciiDoc parser.
 * @returns `true` when a role span is touched anywhere.
 */
function selectionMeetsRoleSpan(state: EditorState, parser: Parser): boolean {
  const { from, to } = state.selection.main;
  for (let number = state.doc.lineAt(from).number; number <= state.doc.lineAt(to).number; number += 1) {
    const line = state.doc.line(number);
    const prefix = LINE_PREFIX.exec(line.text)?.[0].length ?? 0;
    const base = line.from + prefix;
    if (meetsRoleSpan(parser, line.text.slice(prefix), from - base, to - base, false)) return true;
  }
  return false;
}

/**
 * Every inline style the main selection lies wholly inside, with the span of each.
 *
 * Only the selection's line is parsed, on its own, with the document's AsciiDoc parser: a lone line reads as the first
 * line of a paragraph, so styles on continuation lines, in block bodies, titles and table cells are found by the same
 * rules the highlighter uses. Nothing is found inside listing, literal, passthrough, comment or STEM blocks.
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
  if (parser === undefined || to > line.to) return found;
  if (isVerbatimAt(state, from) || enclosingBlock(state, from, STEM_BLOCK)) return found;
  const prefix = LINE_PREFIX.exec(line.text)?.[0].length ?? 0;
  const base = line.from + prefix;
  if (from < base) return found;
  spansIn(parser, line.text.slice(prefix), base, from - base, to - base, found);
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
 * @returns The transaction to dispatch, or `null` when the style cannot be written there.
 */
export function toggleInlineFormatChange(state: EditorState, format: InlineFormat): TransactionSpec | null {
  const span = inlineFormatAt(state, format);
  if (span !== null) {
    return {
      changes: [
        { from: span.from, to: span.from + (span.openLength ?? span.markerLength) },
        { from: span.to - span.markerLength, to: span.to },
      ],
    };
  }
  const parser = state.facet(language)?.parser;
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
 * it changes nothing.
 */
export function toggleInlineFormat(format: InlineFormat): Command {
  return (view) => {
    if (view.state.readOnly) return false;
    const change = toggleInlineFormatChange(view.state, format);
    if (change === null) return false;
    view.dispatch(change);
    return true;
  };
}
