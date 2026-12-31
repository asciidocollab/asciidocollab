/**
 * Which lines go on with a paragraph. Asciidoctor reads attribute entries only between blocks, so a line
 * like `:name: value` right under text is text too.
 */
import {
  BLOCK_ATTRIBUTES_RE,
  IN_ANY_HEADER_RE,
  UNSTYLED_ATTRIBUTES_RE,
  VALUE_CONTINUATION_RE,
  isTermLine,
} from './line-patterns';
import { setextTitleLevel } from '../titles';

/** The opening fence of a block whose lines are no text of the document; group 1 is its closing one, but for Markdown code. */
const VERBATIM_FENCE_RE = /^(?:(-{4,}|\.{4,}|\+{4,}|\/{4,})|```[^`]*)$/;

/**
 * Another line under which a block may start: the fence of a block that holds others or of a table, or the
 * `+` that joins a block to a list item.
 */
const FENCE_RE = /^(?:={4,}|\*{4,}|_{4,}|~{4,}|--|[|,:!]={3,}|\+)$/;

/** An attribute entry, whose value may go on over the next line. */
const ENTRY_RE = /^:!?[\p{L}\p{N}_][^:]*:(?:[ \t]|$)/u;

/** The title of a document or a part, which a header may follow. */
const DOCUMENT_TITLE_RE = /^[=#][ \t]+\S/;

/** A block macro, such as a picture. */
const BLOCK_MACRO_RE = /^[\p{L}\p{N}_-]+::.*\]$/u;

/** Another line that is a block of its own, or leads up to one: a block title, a comment, a section title, a break. */
const SINGLE_LINE_BLOCK_RE = /^(?:\.\.?[^\s.]|\/\/(?!\/)|(?:={2,6}|#{2,6})[ \t]+\S|'{3,}$|<{3,}$| {0,3}([-*_])( *)\1\2\1$)/;

/** An entry of the one attribute that Asciidoctor ignores below the header of a document. */
const HEADER_ENTRY_RE = /^:!?compat-mode!?:/i;

/** The same attribute, for an assignment in a text. */
export const HEADER_ATTRIBUTE = 'compat-mode';

/** What a header may still hold below a line of it. */
const BELOW_IN_HEADER = { author: 'revision', revision: 'entries', entries: 'over', over: 'over' } as const;

/**
 * Where a line stands: where a block may start, in the middle of a paragraph, or in either, as under a
 * description list's text or in a document header.
 */
export type LinePlace = 'start' | 'text' | 'unknown';

/**
 * Follows a document line by line and tells the lines that certainly go on with a paragraph. Where that
 * depends on more than the lines above, as under a description list's text or in a document header, it
 * says no until the next blank line.
 */
export class ParagraphScope {
  /** The last line, when the next one may underline it as a title. */
  private lastText = '';
  /** Whether the last line is an attribute entry whose value goes on. */
  private isWrapped = false;
  /** The fence that closes the listing, literal, passthrough or comment block the next line stands in, or `null`. */
  private closing: string | null = null;
  /** What may still come of the header: the title, the author, the revision, only entries, or nothing. */
  private header: 'title' | 'author' | 'revision' | 'entries' | 'over' = 'title';
  /** Whether the last line is the first text, which an underline makes the title. */
  private isFirstText = false;
  /** Whether a style stands above the first title, which is then no title of the document. */
  private isTitleStyled = false;
  /** Whether the title of the document is underlined. */
  private isUnderlined = false;
  /** Whether the last line is an entry of the header whose value goes on. */
  private isHeaderValueNext = false;

  /** Where the next line stands; the first one can start a block. */
  private place: LinePlace = 'start';

  /**
   * Starts at the first line of a document.
   *
   * @param hasTildeFence - Whether `~~~~` opens a block, as in Asciidoctor.js. In Asciidoctor, which makes the PDF, it is text.
   */
  constructor(private readonly hasTildeFence: boolean) {}

  /**
   * Where the next line stands.
   *
   * @param line - The line, when it may be an entry: one that Asciidoctor ignores is as good as text.
   * @returns `text` when it goes on with a paragraph, unless it ends it: an attribute entry there is text.
   */
  nextPlace(line = ''): LinePlace {
    return this.isBelowHeader() && HEADER_ENTRY_RE.test(line) ? 'text' : this.place;
  }

  /**
   * Whether the line read last stands below the header, where some attributes can no longer be set.
   *
   * @returns `false` in every document with an underlined title, which sets those by itself.
   */
  isBelowHeader(): boolean {
    return this.header === 'over' && !this.isUnderlined;
  }

  /**
   * A follower of its own that starts where this one is.
   *
   * @returns A follower whose reading leaves this one where it is.
   */
  copy(): ParagraphScope {
    return Object.assign(new ParagraphScope(this.hasTildeFence), this);
  }

  /**
   * Takes the next line in.
   *
   * @param text - The line, without its newline.
   */
  read(text: string): void {
    const line = text.trimEnd();
    if (this.passesInside(line)) return;
    const underlined = this.place === 'start' ? null : setextTitleLevel(this.lastText, line);
    // An underlined title turns the old markup on by itself, so below it every entry counts as it always did.
    if (underlined === 0 && this.isFirstText && !this.isTitleStyled) this.isUnderlined = true;
    this.followHeader(line);
    // Only the first line of a paragraph may be a title.
    this.lastText = this.place === 'text' ? '' : line;
    const fence = underlined === null ? VERBATIM_FENCE_RE.exec(line) : null;
    if (fence !== null) {
      this.closing = fence[1] ?? '```';
      // The block ends a paragraph, but a comment does not end a document header.
      if (this.place === 'text') this.place = 'start';
      return;
    }
    if (line === '') this.place = 'start';
    else if (this.place !== 'unknown') this.followText(line, underlined);
  }

  /** Moves past a line in a block whose lines are no text, or in the value of an entry. */
  private passesInside(line: string): boolean {
    if (this.closing !== null) {
      if (line === this.closing) this.closing = null;
      return true;
    }
    if (!this.isWrapped) return false;
    this.isWrapped = VALUE_CONTINUATION_RE.test(line);
    this.isHeaderValueNext = this.isWrapped;
    return true;
  }

  /** Follows a line where it is certain whether a paragraph goes on; it underlines a title of a level, or none. */
  private followText(line: string, underlined: number | null): void {
    if (underlined !== null) this.place = underlined === 0 ? 'unknown' : 'start';
    else if (this.isFence(line)) this.place = 'start';
    else if (this.place === 'start') this.startBlock(line);
    else if (BLOCK_ATTRIBUTES_RE.test(line)) this.place = 'start';
    // In a list item, a block of its own, under which an entry counts.
    else if (BLOCK_MACRO_RE.test(line) || mayEndInBlockStart(line)) this.place = 'unknown';
  }

  private isFence(line: string): boolean {
    return FENCE_RE.test(line) && (this.hasTildeFence || !line.startsWith('~'));
  }

  /** Follows the header, which ends at a blank line below the title, and at the first other line without one. */
  private followHeader(line: string): void {
    const isValue = this.isHeaderValueNext;
    const isEntry = IN_ANY_HEADER_RE.test(line);
    this.isHeaderValueNext = (isValue || line.startsWith(':')) && VALUE_CONTINUATION_RE.test(line);
    this.isFirstText = false;
    if (this.header === 'over' || isValue || isEntry) return;
    if (this.header !== 'title') {
      this.header = line === '' ? 'over' : BELOW_IN_HEADER[this.header];
    } else if (BLOCK_ATTRIBUTES_RE.test(line)) {
      this.isTitleStyled ||= !UNSTYLED_ATTRIBUTES_RE.test(line);
    } else if (line !== '') {
      this.isFirstText = !DOCUMENT_TITLE_RE.test(line);
      this.header = this.isFirstText || this.isTitleStyled ? 'over' : 'author';
    }
  }

  private startBlock(line: string): void {
    if (ENTRY_RE.test(line)) this.isWrapped = VALUE_CONTINUATION_RE.test(line);
    else if (DOCUMENT_TITLE_RE.test(line) || mayEndInBlockStart(line)) this.place = 'unknown';
    else if (isPlainText(line)) this.place = 'text';
  }
}

/**
 * Whether a line where a block may start is the text of a paragraph, or an item of a list.
 *
 * @param line - The line, without the blanks at its end, which is no fence.
 * @returns `false` for anything that is a block of its own, or stands above one.
 */
export function isPlainText(line: string): boolean {
  return ![ENTRY_RE, DOCUMENT_TITLE_RE, BLOCK_ATTRIBUTES_RE, BLOCK_MACRO_RE, SINGLE_LINE_BLOCK_RE].some((rule) => rule.test(line));
}

/** Whether an entry may count right under a line of text: the term of a description list, or an empty table cell. */
function mayEndInBlockStart(line: string): boolean {
  return isTermLine(line) || line.endsWith('|');
}
