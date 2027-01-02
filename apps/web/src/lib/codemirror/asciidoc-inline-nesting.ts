import { dataCellTextRange } from './asciidoc-data-table';
import type { Input, NestedParse, Parser, SyntaxNodeRef } from '@lezer/common';

/** Where a text lies in the node, or the text, it belongs to. */
export interface TextBounds {
  /** Its start. */
  from: number;
  /** Its end. */
  to: number;
}

/** The formatting spans whose text is parsed for the markup inside it, and the mark each is written with. */
export const SPAN_MARKS: Readonly<Record<string, string>> = {
  Bold: '*', Italic: '_', Monospace: '`', Highlight: '#', RoleSpan: '#', Subscript: '~', Superscript: '^',
};

/** An inline macro whose bracketed text is the words the reader sees: a link, an email link, an xref. */
const LABELLED_MACRO_RE = /^(?:link:|mailto:|xref:|(?:https?|ftp|irc):\/\/)/;

/** The spans written with a doubled mark too (`**bold**`), beside the single one. */
const DOUBLED_SPANS = new Set(['Bold', 'Italic', 'Monospace', 'Highlight', 'RoleSpan']);

/** A character that may open markup inside a span; a span with none needs no parse of its own. */
const MARKUP_RE = /[*_`#~^<[{(&+:"'\\]/;

/**
 * Where the text of a formatting span lies between its marks: past `[.role]`, if any, and the opening
 * mark, up to the closing one.
 *
 * @param name - The span's node name (`Bold`, `RoleSpan`…).
 * @param span - The span as written, marks included.
 * @returns The text's range within the span, or `null` when the node is no formatting span.
 */
export function spanTextRange(name: string, span: string): TextBounds | null {
  const mark = SPAN_MARKS[name];
  if (mark === undefined) return null;
  const open = span.startsWith('[') ? span.indexOf(']') + 1 : 0;
  if (span[open] !== mark) return null;
  const width = DOUBLED_SPANS.has(name) && span[open + 1] === mark ? 2 : 1;
  return { from: open + width, to: span.length - width };
}

/** `[from, to)` of `text` without surrounding whitespace, or `null` when nothing else is left. */
function trimmedRange(text: string, from: number, to: number): TextBounds | null {
  const inner = text.slice(from, to);
  const start = from + inner.length - inner.trimStart().length;
  const end = from + inner.trimEnd().length;
  return start < end ? { from: start, to: end } : null;
}

/** A link whose target is wrapped in a passthrough, which may hold a `[` of its own. */
const PASSED_TARGET_RE = /^link:(?:\+{3}.+?\+{3}|\+{2}.+?\+{2}|\${2}.+?\${2}|pass:\[[^\]]*\])/;

/** Brackets that open with a named attribute (`[window=_blank]`): the link shows its target, not a label. */
const ATTRIBUTE_FIRST_RE = /^[ \t]*[\p{L}\p{N}_][\p{L}\p{N}_.-]*[ \t]*=/u;

/**
 * What makes Asciidoctor read the brackets of a link as a list of attributes: a `=`, or the role of a style, which has
 * become one (`<strong class="role">`) by then. The label is the first of them.
 */
const READ_AS_ATTRIBUTES_RE = /=|\[[^[\]]+\][*_`#~^]/;

/** Words that make curved quotes with the quotation marks around them. */
const CURVED_RE = /^`[^]+`$/;

/** Names the quotation marks around the words of a link (`link:a["the words",role=b]`). */
export const QUOTED_WORDS = 'QuotedWords';

/** Names them where the `^` that opens the link in a new window stands before the second one. */
export const QUOTED_WINDOW_WORDS = 'QuotedWindowWords';

/** A label in quotes, in which a backslash goes before a quotation mark that does not end it. */
const QUOTED_RE = /^"((?:[^"\\]|\\.)*)"/;

/** A superscript as Asciidoctor finds one, or an escaped one, which stays text. */
const SUPERSCRIPT_RE = /\\?\^\S[^\s^]*\^/g;

/** Whether `words` end with the `^` that opens the link in a new window, and not with one that closes a superscript. */
function endsWithWindowMark(words: string): boolean {
  if (!words.endsWith('^')) return false;
  const last = [...words.matchAll(SUPERSCRIPT_RE)].at(-1);
  return last === undefined || last[0].startsWith('\\') || last.index + last[0].length < words.length;
}

/**
 * The label a link or cross-reference shows in place of its target (`<<id,the guide>>`,
 * `link:url[the guide^]`, `https://url[the guide,window=_blank]`, `mailto:me@x.org[me,Subject]`).
 *
 * @param name - The node's name: `InlineMacro`, or `XrefLabel` for the label of a `<<…>>`.
 * @param source - The node as written.
 * @returns The label's range in it, without quotes, the `^` new-window mark or trailing attributes, or
 *   `null` when it shows none.
 */
export function labelRange(name: string, source: string): TextBounds | null {
  if (name === 'XrefLabel') return trimmedRange(source, 0, source.length);
  if (name !== 'InlineMacro' || !LABELLED_MACRO_RE.test(source) || !source.endsWith(']')) return null;
  const from = source.indexOf('[', PASSED_TARGET_RE.exec(source)?.[0].length ?? 0) + 1;
  const content = source.slice(from, -1);
  if (ATTRIBUTE_FIRST_RE.test(content)) return null;
  let to = source.length - 1;
  if (READ_AS_ATTRIBUTES_RE.test(content) || (source.startsWith('mailto:') && content.includes(','))) {
    const quoted = QUOTED_RE.exec(content);
    if (quoted !== null) {
      const words = quoted[1];
      if (CURVED_RE.test(words)) return trimmedRange(source, from + 2, from + words.length);
      return trimmedRange(source, from + 1, from + 1 + words.length - (endsWithWindowMark(words) ? 1 : 0));
    }
    if (content.includes(',')) to = from + content.indexOf(',');
  }
  if (endsWithWindowMark(source.slice(from, to))) to--;
  return trimmedRange(source, from, to);
}

/**
 * Where the text of a footnote lies in its macro: between the brackets, past the id in the older
 * `footnoteref:[id,text]`.
 *
 * @param source - The macro as written.
 * @returns The text's range, or `null` when the macro only refers to a footnote by its id.
 */
export function footnoteTextRange(source: string): TextBounds | null {
  const open = source.indexOf('[') + 1;
  const comma = source.startsWith('footnoteref:') ? source.indexOf(',', open) + 1 : open;
  return comma === 0 ? null : trimmedRange(source, comma, source.length - 1);
}

/** The macro forms of an index term that is shown and of an anchor; both take their text in brackets. */
const TERM_OR_ANCHOR_MACRO_RE = /^(?:indexterm2:|anchor:[^[]*)\[/;

/** The words of a link or of another macro whose brackets hold text. */
function macroTextRange(source: string): TextBounds | null {
  const open = TERM_OR_ANCHOR_MACRO_RE.exec(source)?.[0].length;
  return open === undefined ? labelRange('InlineMacro', source) : trimmedRange(source, open, source.length - 1);
}

/** The text of an anchor, `[[id,text]]`, which the references to it show. */
function anchorTextRange(source: string): TextBounds | null {
  const comma = source.indexOf(',');
  return comma === -1 ? null : trimmedRange(source, comma + 1, source.length - 2);
}

/** Finds the text in each inline node, beside the formatting spans, that holds text with markup of its own. */
const TEXT_RANGES: Readonly<Record<string, (source: string) => TextBounds | null>> = {
  InlineMacro: macroTextRange,
  XrefLabel: (source) => labelRange('XrefLabel', source),
  Footnote: footnoteTextRange,
  InlineAnchor: anchorTextRange,
  // `((term))` and "`quoted`": two characters on each side.
  IndexTerm: (source) => trimmedRange(source, 2, source.length - 2),
  SmartQuote: (source) => trimmedRange(source, 2, source.length - 2),
};

/**
 * Where the text lies in an inline node that can hold markup of its own: between the marks of a formatting span, or the
 * words of a link, a cross-reference, a footnote, an anchor, an index term or a quotation in curved quotes.
 *
 * @param name - The node's name.
 * @param source - The node as written.
 * @returns The text's range in it, or `null` when the node shows no such text.
 */
export function inlineTextRange(name: string, source: string): TextBounds | null {
  return name in TEXT_RANGES ? TEXT_RANGES[name](source) : spanTextRange(name, source);
}

/** The cells of a delimited-data table whose text holds inline markup; a literal cell's is verbatim. */
const INLINE_DATA_CELLS = new Set([
  'DataCell', 'HeaderDataCell', 'HeaderStyleDataCell', 'StrongDataCell', 'EmphasisDataCell', 'MonospaceDataCell',
]);

/** Whether a node is a cell of a comma- or tab-separated table, which may be quoted. */
export function isQuotedDataCell(node: SyntaxNodeRef): boolean {
  return node.node.parent?.name === 'CsvTableBlock';
}

/**
 * Parse the text of a cell of a delimited-data table (`,===`): inline markup, or the blocks of an AsciiDoc cell.
 *
 * @param node - The node the outer parse produced.
 * @param input - The document.
 * @param inlineParser - The parser for inline text.
 * @param blockParser - The parser for an AsciiDoc cell's blocks.
 * @returns The nested parse, or `null` for any other node or a text with nothing to parse.
 */
export function nestDataCell(node: SyntaxNodeRef, input: Input, inlineParser: () => Parser, blockParser: () => Parser): NestedParse | null {
  const holdsBlocks = node.name === 'AsciidocDataCell';
  if (!holdsBlocks && !INLINE_DATA_CELLS.has(node.name)) return null;
  const source = input.read(node.from, node.to);
  const range = dataCellTextRange(source, isQuotedDataCell(node));
  if (range === null || (!holdsBlocks && !MARKUP_RE.test(source.slice(range.from, range.to)))) return null;
  return {
    parser: holdsBlocks ? blockParser() : inlineParser(),
    overlay: [{ from: node.from + range.from, to: node.from + range.to }],
  };
}

/** What stands right around the text of a node named `name`, which has `opening` in front of it and `closing` behind it. */
function edgeOf(name: string, opening: string, closing: string): string {
  if (opening.endsWith('"`')) return 'SmartQuote';
  if (!opening.endsWith('"')) return name;
  return closing.startsWith('^') ? QUOTED_WINDOW_WORDS : QUOTED_WORDS;
}

/**
 * Parse the text of a formatting span, or the words of a link and the like, for the markup nested in it
 * (`*see _this_ link:a[the `x` page]*`).
 *
 * The tokenizer reads a span as one token, since only it can apply the word-boundary rules; the nested
 * tree is laid over the text between the marks, so the span's own node stays as it was.
 *
 * @param node - The node the outer parse produced.
 * @param input - The document.
 * @param parserFor - The parser for text inside a span of the given node name, and next to what `edge` names: the span, or
 *   the quotation marks around the words of a link.
 * @returns The nested parse, or `null` for any other node or a text with no markup in it.
 */
export function nestInlineMarkup(node: SyntaxNodeRef, input: Input, parserFor: (span: string, edge: string) => Parser): NestedParse | null {
  if (!(node.name in SPAN_MARKS) && !(node.name in TEXT_RANGES)) return null;
  const span = input.read(node.from, node.to);
  const range = inlineTextRange(node.name, span);
  if (range === null || range.from >= range.to || !MARKUP_RE.test(span.slice(range.from, range.to))) return null;
  const edge = edgeOf(node.name, span.slice(0, range.from), span.slice(range.to));
  return { parser: parserFor(node.name, edge), overlay: [{ from: node.from + range.from, to: node.from + range.to }] };
}
