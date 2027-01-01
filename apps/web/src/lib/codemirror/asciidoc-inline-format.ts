import type { EditorState, TransactionSpec } from '@codemirror/state';
import type { Command } from '@codemirror/view';
import { language } from '@codemirror/language';
import type { Parser } from '@lezer/common';
import { pairedStyle, readingInside, withoutEdges, type InlineReading } from './asciidoc-inline-reading';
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

/** A role at the end of a text. */
const ROLE_BEFORE_RE = /(?<!\\)\[[^[\]]+\]$/;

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
  const markerLength = text[from - 1] === mark && text[to] === mark ? 2 : 1;
  const open = from - markerLength + 1;
  // The node of these two begins at the mark, also behind a role.
  const role = ROLE_BEFORE_RE.exec(text.slice(0, open))?.[0].length ?? 0;
  return { from: open - role, to: to + markerLength - 1, markerLength, openLength: role + markerLength };
}

/**
 * Adds the styles around `[from, to]` to `found`, the innermost last.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param reading - The line, or the text inside one of its nodes.
 * @param from - Start of the selection in the line.
 * @param to - End of the selection in the line.
 * @param found - The styles found so far, with their places in the line.
 */
function addStylesAround(parser: Parser, reading: InlineReading, from: number, to: number, found: Map<InlineFormat, InlineSpan>): void {
  const { base, text, tree } = reading;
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
      const span = styleSpan(text, node.from, node.to, format);
      const contentFrom = base + span.from + (span.openLength ?? span.markerLength);
      const contentTo = base + span.to - span.markerLength;
      // Inside means within the marks, or a selection of exactly the styled text marks included.
      const isCovered = from === base + span.from && to === base + span.to;
      if (!isCovered && (contentFrom > from || to > contentTo)) return;
      const { range, crossed } = pairedStyle(parser, reading, node);
      const paired = styleSpan(text, range.from, range.to, format);
      found.set(format, { ...paired, from: base + paired.from, to: base + paired.to });
      const inside = readingInside(reading, node);
      // In `_*word*_` the stars are text to Asciidoctor. The button writes them so, and has to take them away again.
      visit(inside !== null && format === 'italic' ? withoutEdges(parser, inside) : inside);
      visit(crossed);
    },
  });
}

/** Whether `[from, to]` in the line meets a role span, its edges included, in `reading` or in the text inside its nodes. */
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

/** Reads a line, or what follows its marker. */
function readLine(parser: Parser, text: string): InlineReading {
  return { text, tree: parser.parse(text), base: 0 };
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
    if (meetsRoleSpan(readLine(parser, line.text.slice(prefix)), from - base, to - base)) return true;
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
  addStylesAround(parser, readLine(parser, line.text.slice(prefix)), from - base, to - base, found);
  for (const [format, span] of found) found.set(format, { ...span, from: base + span.from, to: base + span.to });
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
