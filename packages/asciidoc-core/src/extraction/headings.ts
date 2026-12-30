/** What two lines have to be for the first to be a title. Where a title may stand is the reader's to say. */
import { conditionalLineKind } from '../conditional-regions';
import { BLOCK_ATTRIBUTES_RE } from './grammar';
import { BYTE_ORDER_MARK } from '../reader/source-line';

/** The underline chars of a two-line section title, by level (`=` is the document title). */
const SETEXT_UNDERLINES = '=-~^+';

/** What Asciidoctor reads a title line as first: a comment, an attribute entry, a preprocessor directive. */
const NOT_SETEXT_TITLE_RES = [/^\/\//, /^:!?[\p{L}\p{N}_][\p{L}\p{N}_-]*!?:(?:[ \t]|$)/u, /^(?:ifn?def|ifeval|endif|include)::/];

/** The same for a block attribute line, empty or not, and a block anchor. */
const ATTRIBUTE_LINE_RES = [/^\[\]$/, /^\[[\p{L}\p{N}_.#%{,"'].*\]$/u, /^\[\[[\p{L}_:][\p{L}\p{N}_:.-]*(?:,.*)?\]\]$/u];

/**
 * The level of a two-line (setext) section title, by Asciidoctor's rule: a title line that holds a
 * letter or digit and does not start with `.`, over a line of one repeated `=`, `-`, `~`, `^` or `+`
 * (levels 0 to 4) whose length is within one of the title's. Trailing whitespace is ignored, as
 * Asciidoctor strips it from every line. Position (a block boundary outside delimited blocks) is the
 * caller's to check.
 *
 * @param titleLine - The first line, without its newline.
 * @param underlineLine - The second line, without its newline.
 * @returns The level, or `null` when the two lines are no section title.
 */
export function setextTitleLevel(titleLine: string, underlineLine: string): number | null {
  const title = titleLine.trimEnd();
  const underline = underlineLine.trimEnd();
  if (title.startsWith('.') || !/[\p{L}\p{N}]/u.test(title) || [...NOT_SETEXT_TITLE_RES, ...ATTRIBUTE_LINE_RES].some((pattern) => pattern.test(title))) return null;
  const level = underline === '' ? -1 : SETEXT_UNDERLINES.indexOf(underline[0]);
  if (level < 0 || underline !== underline[0].repeat(underline.length)) return null;
  return Math.abs(title.length - underline.length) < 2 ? level : null;
}

// A title behind its marker, AsciiDoc's `=` or Markdown's `#`. Group 2 starts at the first non-space, so it and the separator never compete for the same spaces.
const MARKED_TITLE_RE = /^(={1,6}|#{1,6})[ \t]+([^ \t].*)$/;

/**
 * Finds the title a line has behind its marker, as in `== Title` and `## Title`. Whether a title may stand there is
 * the caller's to check.
 *
 * @param line - The line, without its newline.
 * @returns The title, without a marker repeated after it (`== Title ==`), or `null` when the line has no such title.
 */
export function markedTitleAt(line: string): string | null {
  const marked = MARKED_TITLE_RE.exec(line);
  if (marked === null) return null;
  const [, marker, written] = marked;
  const text = written.trimEnd();
  const inner = text.endsWith(marker) ? text.slice(0, -marker.length) : '';
  return /[ \t]$/.test(inner) && inner.trim() !== '' ? inner.trimEnd() : text;
}

/**
 * Takes the byte order mark off the first line of a file, where it hides attributes or a condition. In front of
 * other text it stays, as places in the text are counted with it.
 *
 * @param line - The first line.
 * @returns The line to read.
 */
export function withoutByteOrderMark(line: string): string {
  const bare = line.startsWith(BYTE_ORDER_MARK) ? line.slice(1) : line;
  return BLOCK_ATTRIBUTES_RE.test(bare) || conditionalLineKind(bare) !== null ? bare : line;
}
