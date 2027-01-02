import { NodeProp, type Parser, type SyntaxNodeRef, type Tree } from '@lezer/common';
import { inlineTextRange, SPAN_MARKS, spanTextRange, type TextBounds } from './asciidoc-inline-nesting';

/** A text with the tree of the styles and links in it: a line, or the text inside one of its nodes. */
export interface InlineReading {
  /** The text. */
  text: string;
  /** Its tree, whose positions are those of `text`. */
  tree: Tree;
  /** Where the text starts in the document. */
  base: number;
}

/** A link, or another node that is no style and whose words hold styles of their own. */
interface InlineLink extends TextBounds {
  /** Its words. */
  words: TextBounds;
  /** The words with their tree; `null` when there is no markup in them. */
  reading: InlineReading | null;
}

/** A style as a tree has it. */
interface StyleNode extends TextBounds {
  /** The text between its marks with its tree; `null` when there is no markup in it. */
  inside: InlineReading | null;
}

/** A style with the marks that belong together. */
export interface PairedStyle {
  /** The style from its opening mark, a role in front of it included, to the end of its closing mark. */
  range: TextBounds;
  /** The words of the link that Asciidoctor ends the style in, though it starts before them; `null` for any other. */
  crossed: InlineReading | null;
}

/** Put in front of a part of a line that is read on its own, so that it does not start a line (`// x` a comment). */
const INLINE_LEAD = 'x ';

/** What a link, or another node whose words hold styles of their own, starts with. */
const LINK_START_RE = /(?:link|mailto|xref|footnote|footnoteref|anchor|indexterm2|https?|ftp|irc):|<<|\[\[|\(\(|["']`/g;

/** The mark of any style. */
const STYLE_MARK_RE = /[*_`#~^]/;

/**
 * The text inside a node, as the language has read it for the colors.
 *
 * @param reading - The reading `node` is in.
 * @param node - A node of its tree.
 * @returns The text between the marks of a style, or the words of a link; `null` when there is no markup in it.
 */
export function readingInside(reading: InlineReading, node: SyntaxNodeRef): InlineReading | null {
  const mounted = node.tree?.prop(NodeProp.mounted);
  const range = mounted?.overlay?.[0];
  if (mounted === undefined || range === undefined) return null;
  const from = node.from + range.from;
  return { text: reading.text.slice(from, node.from + range.to), tree: mounted.tree, base: reading.base + from };
}

/**
 * Reads a text on its own, as if nothing stood against its ends. Nothing in it starts a line: `- a` is text.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param text - Words of a paragraph, or of a node inside one.
 * @param base - Where they start in the document.
 * @returns Its reading.
 */
export function readInline(parser: Parser, text: string, base: number): InlineReading {
  const source = INLINE_LEAD + text;
  return { text: source, tree: parser.parse(source), base: base - INLINE_LEAD.length };
}

/** Every link in `reading`, those inside a style left out. All places count from where the base of `reading` does. */
function linksIn(reading: InlineReading): InlineLink[] {
  const found: InlineLink[] = [];
  reading.tree.iterate({
    enter(node) {
      const source = reading.text.slice(node.from, node.to);
      const words = spanTextRange(node.name, source) === null ? inlineTextRange(node.name, source) : null;
      const from = reading.base + node.from;
      if (words === null) return;
      found.push({
        from, to: reading.base + node.to, words: { from: from + words.from, to: from + words.to }, reading: readingInside(reading, node),
      });
    },
  });
  return found;
}

/** Reads `text` from `from` on; the places in the reading still count from the start of `text`. */
function readFrom(parser: Parser, text: string, from: number): InlineReading {
  const source = INLINE_LEAD + text.slice(from);
  return { text: source, tree: parser.parse(source), base: from - INLINE_LEAD.length };
}

/**
 * The link that `style` ends in the words of, although it starts before the link, and all links after that one.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param text - The text the style is in.
 * @param style - The style, with its places in `text`.
 * @returns The links in order; none when the style ends in no link.
 */
function crossedLinks(parser: Parser, text: string, style: StyleNode): InlineLink[] {
  // A link that ends inside the style is no such link. Where a mark follows its `]`, that may be the end of a role instead.
  const ended = style.inside === null ? [] : linksIn(style.inside).filter(({ to }) => !STYLE_MARK_RE.test(text.charAt(to)));
  for (const { index } of text.slice(style.from, style.to).matchAll(LINK_START_RE)) {
    const start = style.from + index;
    if (ended.some(({ from, to }) => from <= start && start < to)) continue;
    // The character before it decides whether a link starts there; a mark there is that of a style around the link.
    const isAfterMark = start === 0 || STYLE_MARK_RE.test(text.charAt(start - 1));
    const links = linksIn(readFrom(parser, text, isAfterMark ? start : start - 1));
    const crossed = links.findIndex(({ words }) => words.from < style.to && style.to <= words.to);
    if (crossed !== -1) return links.slice(crossed);
  }
  return [];
}

/** The style named `name` that starts at `start` in `text`; `null` when none does. */
function styleAt(parser: Parser, text: string, start: number, name: string): StyleNode | null {
  let found: StyleNode | null = null;
  const reading = readFrom(parser, text, start);
  reading.tree.iterate({
    to: INLINE_LEAD.length + 1,
    enter(node) {
      if (node.name !== name || reading.base + node.from !== start) return;
      found = { from: start, to: reading.base + node.to, inside: readingInside(reading, node) };
    },
  });
  return found;
}

/** Whether a style with the marks of `name`, in the words that `reading` holds or in a style there, has one at `mark`. */
function hasMarkAt(reading: InlineReading | null, name: string, mark: number): boolean {
  let isFound = false;
  reading?.tree.iterate({
    enter(node) {
      const from = reading.base + node.from;
      const to = reading.base + node.to;
      isFound ||= from <= mark && mark < to && (SPAN_MARKS[node.name] === SPAN_MARKS[name] || hasMarkAt(readingInside(reading, node), name, mark));
      return !isFound;
    },
  });
  return isFound;
}

/** `text` with letters in place of the words of `links`, so that no markup is left in them. */
function withPlainWords(text: string, links: readonly InlineLink[]): string {
  let plain = '';
  let end = 0;
  for (const { words } of links) {
    plain += text.slice(end, words.from) + text.slice(words.from, words.to).replaceAll(/\S/g, 'x');
    end = words.to;
  }
  return plain + text.slice(end);
}

/**
 * Finds the marks of a style that belong together.
 *
 * In `*see link:x[a *bold* c] now*` Asciidoctor takes the first two stars for a pair, and so does the tree. Taking away
 * those two would leave half of each style behind: the pair of the first star is the last one. It is found by reading the
 * text once more with no markup in the words of the link, and only for a style that ends at the mark of another in such
 * words: in `*link:x[the page*] and *then*` the words hold one star, which is that of the style around them.
 *
 * @param parser - The document's AsciiDoc parser.
 * @param reading - The reading the style is in.
 * @param node - The style's node.
 * @returns The style with its own marks; those of the tree when nothing else closes it.
 */
export function pairedStyle(parser: Parser, reading: InlineReading, node: SyntaxNodeRef): PairedStyle {
  const asRead = { from: node.from, to: node.to };
  let { text } = reading;
  let style: StyleNode = { ...asRead, inside: readingInside({ ...reading, base: 0 }, node) };
  let links = crossedLinks(parser, text, style);
  const isAnothersMark = (): boolean => links.length > 0 && hasMarkAt(links[0].reading, node.name, style.to - 1);
  const words = links.at(0)?.reading ?? null;
  const crossed = words && { ...words, base: reading.base + words.base };
  while (isAnothersMark()) {
    text = withPlainWords(text, links);
    const next = styleAt(parser, text, node.from, node.name);
    if (next === null) return { range: asRead, crossed };
    style = next;
    links = crossedLinks(parser, text, style);
  }
  return { range: { from: style.from, to: style.to }, crossed };
}
