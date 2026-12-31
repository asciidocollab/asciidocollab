import { BLOCK_ATTRIBUTES_RE, COMPOUND_FENCE_RE, isListItemLine, STYLE_RE, VALUE_CONTINUATION_RE } from './line-patterns';
import { setextTitleLevel } from '../titles';
import { isPlainText, ParagraphScope, type LinePlace } from './paragraph-scope';
import { VERBATIM_STYLES } from '../reader/block-styles';
import { ALL_LISTS, blockMacroOf, isBreak, itemOf, LONGEST_LOOK } from '../reader/line-grammar';
import { withoutTrailingBlanks } from '../reader/source-line';
import { OpenItem } from './open-item';

/** Every line that opens a delimited block; group 1 closes a Markdown code block, whatever its language. */
const FENCE_RE = /^(?:-{4,}|\.{4,}|={4,}|\*{4,}|_{4,}|\+{4,}|~{4,}|\/{4,}|--|[|,:!]={3,}|(```)[^`]*)$/;

/** The fence that closes a listing, literal or passthrough block, or a Markdown code block. */
const VERBATIM_CLOSING_RE = /^(?:-{4,}|\.{4,}|\+{4,}|```)$/;

/** The fence of an open block or a quote, whose lines a style may show as they are. */
const STYLED_FENCE_RE = /^(?:--|_{4,})$/;

/** The fence of a table. */
const TABLE_FENCE_RE = /^[|,:!]=/;

/** The fence of a comment block. */
const COMMENT_FENCE_RE = /^\/{4,}$/;

/** A block title, an attribute entry or a comment line, which leaves what stands above the next block in force. */
const METADATA_LINE_RE = /^(?:\.\.?[^\s.]|:!?\w[^:]*:(?:[ \t]|$)|\/\/(?!\/))/;

/** A section title written with its own marker. */
const MARKED_TITLE_RE = /^(?:={1,6}|#{1,6})[ \t]+\S/;

/** The title of a document, written the same way. */
const DOCUMENT_TITLE_RE = /^[=#][ \t]/;

/** A description-list term with no text of its own, which takes the next text for it, even below a blank line. */
const BARE_TERM_RE = /(?::{2,4}|;;)$/;

/** Block attributes that name a style, in quotes or not; one that refers to an attribute may be any style. */
const NAMED_STYLE_RE = /^\["?([A-Za-z{][\w-]*)(?=[\s"\],.#%}])/;

/** An attribute entry whose value goes on over the next line. */
const WRAPPED_ENTRY_RE = /^:.* \\$/;

/**
 * Follows the delimited blocks that stand in no other block, fed the lines of the assembled document that
 * Asciidoctor's parser reads, to find the comment blocks it skips. Asciidoctor reads a block whole, up to
 * its own closing fence, so one open fence is all there is to know.
 *
 * It never guesses: from the first fence that may as well be text (in a `[source]` paragraph or a wrapped
 * attribute value, say) it knows no comment block any more.
 */
export class TopLevelBlocks {
  /** The line that closes the open block. */
  private closing: string | null = null;
  /** A style shows the lines of the open block as they are. */
  private isStyledVerbatim = false;
  /**
   * The line that closes the listing, literal, passthrough or comment block inside the open one. Nothing
   * else inside a block is followed, so the line that opened it may have been text.
   */
  private innerClosing: string | null = null;
  /** A fence was met that may be text, so what is open is not known from there on. */
  private lost = false;
  /**
   * The paragraph or list item the last line belongs to: an `ordinary` one, which a fence ends, or an
   * `opaque` one, which may hold the fence, or a `styled` one, which holds any line up to a blank one or a `+`.
   */
  private paragraph: 'none' | 'ordinary' | 'opaque' | 'styled' = 'none';
  /** The last line of the paragraph, or the fence just read, which the line below may underline as a title. */
  private lastText = '';
  /** Whether that line is a title if it is underlined: it opened its paragraph, at the start of a section's block. */
  private mayBeTitle = false;
  /** Nothing but attributes, entries and comments since a blank line, a title or the end of a block. */
  private atBlockStart = true;
  /** The last text is a term that still waits for its own. */
  private underTerm = false;
  /** The style above the next block, or an empty string. */
  private style = '';
  /** The style above makes the next open block a comment. */
  private isCommentNext = false;
  /** The paragraph is certain to stand in no list, so that nothing but a fence, block attributes or a blank line ends it. */
  private isInText = false;
  /** The paragraph the last line belongs to is a list item's. */
  private inItem = false;
  /** The outermost list item that Asciidoctor still reads lines for. */
  private item: OpenItem | null = null;
  /** How many items and delimited blocks that Asciidoctor reads to their end began so far. */
  private wholes = 0;
  /** A `+` stands above, which may join the next block to a list item. */
  private joined = false;
  /** Under a document title, up to a blank line, where a fence may be the author line. */
  private inHeader = false;
  /** Something of the body, or its title, was read. */
  private hasBlock = false;
  /** The last block is the first one, whose title is that of the document. */
  private isFirst = false;
  /** The last line is an attribute entry whose value goes on. */
  private wraps = false;
  /** The paragraph the last line belongs to, in whichever block it stands. */
  private text: ParagraphScope;

  /**
   * Starts at the top of a document.
   *
   * @param isPdf - Whether Asciidoctor reads it, for which `~~~~` is no fence, and not Asciidoctor.js.
   */
  constructor(private readonly isPdf: boolean) {
    this.text = new ParagraphScope(!isPdf);
  }

  /**
   * A tracker of its own that starts where this one is.
   *
   * @returns A tracker whose reading leaves this one where it is.
   */
  copy(): TopLevelBlocks {
    return Object.assign(new TopLevelBlocks(this.isPdf), this, { text: this.text.copy(), item: this.item?.copy() ?? null });
  }

  /**
   * Whether the next line stands in a listing, literal or passthrough block, where it is shown as it is.
   *
   * @returns `true` in such a block, or in one that likely stands in another block; `false` anywhere else,
   *   or once what is open is not known.
   */
  isInVerbatim(): boolean {
    const closing = this.innerClosing ?? this.closing;
    return !this.lost && closing !== null && VERBATIM_CLOSING_RE.test(closing);
  }

  /**
   * The delimited block or list item the next line stands in. Asciidoctor reads each to its end before it applies the
   * entries in it, and applies them before it reads the next.
   *
   * @returns A number no other block or item has; 0 outside of them, and where what is open is not known.
   */
  wholeBlock(): number {
    return this.item !== null || (!this.lost && this.closing !== null) ? this.wholes : 0;
  }

  /**
   * Whether the next line stands in a delimited block, whose lines are not followed closely.
   *
   * @returns `true` as well once what is open is not known.
   */
  isInBlock(): boolean {
    return this.lost || this.closing !== null;
  }

  /**
   * Whether the next line stands in a table, where an entry counts for the document in its cell alone.
   *
   * @returns `false` as well once what is open is not known.
   */
  isInTable(): boolean {
    return !this.lost && TABLE_FENCE_RE.test(this.closing ?? '');
  }

  /**
   * Where the next line stands, in whichever block; an attribute entry in a paragraph is text.
   *
   * @param line - The line, when it may be an entry that Asciidoctor ignores.
   * @returns Whether a block may start there, a paragraph goes on, or neither is certain.
   */
  nextPlace(line?: string): LinePlace {
    if (!this.lost && (this.wraps || this.paragraph === 'styled' || (this.closing !== null && this.isStyledVerbatim))) return 'text';
    const isInText = this.item === null ? this.isInText && this.paragraph === 'ordinary' && !this.lost : this.item.isInText();
    return isInText ? 'text' : this.text.nextPlace(line);
  }

  /**
   * Whether the header of the document is over.
   *
   * @returns `true` below the line that ended it.
   */
  isBelowHeader(): boolean {
    return this.text.isBelowHeader();
  }

  /**
   * Finds the end of the comment block a line opens. A comment in another block, or joined to a list item,
   * is not one: Asciidoctor reads the directives in it, with the rest of that block, before it parses any.
   *
   * @param lines - The lines of the file.
   * @param index - The line, which must be the next one to read.
   * @returns The index of the closing fence, or -1 when the line is not certain to open a comment block, or
   *   the file does not close it.
   */
  commentEnd(lines: readonly string[], index: number): number {
    const line = withoutTrailingBlanks(lines[index]);
    const isKnown = !this.lost && this.closing === null && !this.joined && !this.wraps && (this.paragraph === 'none' || this.paragraph === 'ordinary');
    const isComment = COMMENT_FENCE_RE.test(line.slice(0, LONGEST_LOOK)) || (this.isCommentNext && line === '--');
    if (!isKnown || !isComment) return -1;
    for (let at = index + 1; at < lines.length; at += 1) if (withoutTrailingBlanks(lines[at]) === line) return at;
    return -1;
  }

  /**
   * Moves past a piece of the assembled document.
   *
   * @param text - One line or more.
   */
  read(text: string): void {
    for (const whole of text.split('\n')) {
      const line = whole.length > LONGEST_LOOK ? whole.slice(0, LONGEST_LOOK / 2) + whole.slice(-LONGEST_LOOK / 2) : whole;
      // In the middle of a paragraph, what looks like an attribute entry is text, and wraps nothing.
      const mayWrap = this.text.nextPlace() !== 'text';
      this.text.read(line);
      this.readLine(withoutTrailingBlanks(line), mayWrap);
    }
  }

  private readLine(line: string, mayWrap: boolean): void {
    const fence = this.isPdf && line.startsWith('~') ? null : FENCE_RE.exec(line);
    const above = this.item;
    this.enterItem(above?.read(line, fence && (fence[1] ?? line)) ?? null);
    if (this.lost) return;
    if (this.closing !== null) {
      // A Markdown fence with a language may be the text of a two-line title.
      if (setextTitleLevel(this.lastText, line) !== null) this.lost = true;
      this.lastText = '';
      this.readInner(line, this.closing);
      if (line === this.closing) this.closing = null;
      return;
    }
    const wrapped = this.wraps;
    const underlined = this.paragraph === 'none' ? null : setextTitleLevel(this.lastText, line);
    this.wraps = (mayWrap && WRAPPED_ENTRY_RE.test(line)) || (wrapped && VALUE_CONTINUATION_RE.test(` ${line}`));
    if (line === '') {
      // Under a second blank line, a bare term takes even a fence for its text.
      const mayTakeFence = this.underTerm && this.atBlockStart;
      this.startBlock();
      this.inHeader = false;
      if (mayTakeFence) this.paragraph = 'opaque';
    } else if (underlined !== null && this.mayBeTitle) {
      this.item = null;
      this.startBlock();
      this.inHeader = this.isFirst && underlined === 0;
    } else if (fence === null || this.paragraph === 'styled') {
      this.readText(line, wrapped);
    } else {
      // The fence that ends a list item is no text, whatever stands above it.
      const endsItem = above !== null && this.item === null;
      const mayBeUnderline = underlined !== null && !this.isInText;
      const mayBeInHeader = this.inHeader && !COMMENT_FENCE_RE.test(line);
      if (!endsItem && (wrapped || mayBeUnderline || mayBeInHeader || this.paragraph === 'opaque')) this.lost = true;
      else this.openBlock(line, fence[1] ?? line);
    }
  }

  /** Goes on in an item, which may be the same as before, or outside of any. */
  private enterItem(item: OpenItem | null): void {
    if (item !== null && item !== this.item) this.wholes += 1;
    this.item = item;
  }

  /** Follows the block inside the open one, which the open one's own closing fence ends too. */
  private readInner(line: string, closing: string): void {
    if (line === closing || line === this.innerClosing) this.innerClosing = null;
    else if (this.innerClosing === null && COMPOUND_FENCE_RE.test(closing)) {
      const fence = FENCE_RE.exec(line);
      const opened = fence?.[1] ?? line;
      if (fence !== null && (VERBATIM_CLOSING_RE.test(opened) || COMMENT_FENCE_RE.test(opened))) this.innerClosing = opened;
    }
  }

  /** Ends the paragraph where the next line opens a block of its own. */
  private startBlock(): void {
    this.paragraph = 'none';
    this.lastText = '';
    this.inItem = false;
    this.atBlockStart = true;
    this.mayBeTitle = false;
  }

  /** Opens the block of a fence. */
  private openBlock(fence: string, closing: string): void {
    const isComment = COMMENT_FENCE_RE.test(fence);
    this.closing = closing;
    if (this.item === null) this.wholes += 1;
    this.isStyledVerbatim = STYLED_FENCE_RE.test(fence) && VERBATIM_STYLES.has(this.style);
    this.startBlock();
    this.lastText = fence;
    // Text right under a block joined to a list item belongs to the item too.
    this.atBlockStart = !this.joined;
    this.joined = false;
    // Block attributes above a comment are those of the block below it.
    if (!isComment) {
      this.style = '';
      this.hasBlock = true;
    }
    this.isCommentNext = this.isCommentNext && isComment;
  }

  /** Moves past a line that is neither blank, nor a fence, nor the underline of a title. */
  private readText(line: string, wrapped: boolean): void {
    this.mayBeTitle = false;
    this.lastText = line;
    if (wrapped) {
      this.paragraph = 'opaque';
    } else if (this.paragraph === 'styled' && line !== '+') {
      // Nothing in such a paragraph is anything but text.
    } else if (line === '+' && (this.item !== null || this.paragraph !== 'none')) {
      // Outside of a list, it is text.
      this.joined = this.item !== null;
      this.isInText = !this.joined;
      if (this.paragraph !== 'opaque') this.paragraph = this.joined ? 'none' : 'ordinary';
    } else if (BLOCK_ATTRIBUTES_RE.test(line)) {
      // Right under text, it may stand in a list item, or be text itself.
      this.atBlockStart = this.paragraph === 'none' ? this.atBlockStart : this.paragraph === 'ordinary' && this.item === null;
      if (this.paragraph === 'ordinary') this.paragraph = 'none';
      this.style = NAMED_STYLE_RE.exec(line)?.[1] ?? this.style;
      // Right under a document title, the line is its author, and in a list item or a sample, text.
      const isText = this.inHeader || this.inItem || this.item !== null || this.paragraph === 'opaque';
      this.isCommentNext = !isText && (STYLE_RE.exec(line)?.[1] ?? (this.isCommentNext ? 'comment' : '')) === 'comment';
    } else if (this.paragraph !== 'none') {
      this.underTerm = this.item !== null && BARE_TERM_RE.test(line);
      this.isCommentNext = false;
    } else if (!METADATA_LINE_RE.test(line)) {
      this.startParagraph(line);
      this.underTerm = this.item !== null && BARE_TERM_RE.test(line);
      this.atBlockStart = this.paragraph === 'none';
    }
  }

  /** Starts a title, an item or a paragraph; only one that nothing above has a say in may be a title. */
  private startParagraph(line: string): void {
    const isOwnBlock = this.atBlockStart && !this.joined && !this.underTerm;
    const isAlone = this.item === null && !this.inHeader;
    const isVerbatim = VERBATIM_STYLES.has(this.style);
    this.followHeader();
    if (isAlone && isOwnBlock && MARKED_TITLE_RE.test(line)) {
      this.inHeader = this.isFirst && DOCUMENT_TITLE_RE.test(line);
    } else if (!isAlone || isVerbatim || !(isBreak(line) || blockMacroOf(line) !== null)) {
      const item = isAlone && !isVerbatim ? itemOf(line, ALL_LISTS) : null;
      const mayBeVerbatim = isVerbatim || this.style.startsWith('{') || (/^[ \t]/.test(line) && this.item !== null);
      if (isAlone && isVerbatim) this.paragraph = 'styled';
      else this.paragraph = mayBeVerbatim ? 'opaque' : 'ordinary';
      this.mayBeTitle = isAlone && isOwnBlock;
      this.isInText = isAlone && item === null && isPlainText(line);
      if (item !== null) this.enterItem(new OpenItem(item, this.isPdf));
    }
    this.inItem = isListItemLine(line);
    this.style = '';
    this.isCommentNext = false;
    this.joined = false;
  }

  /** Notes that a block starts: only a title that comes first has a header, and in Asciidoctor.js only one without a style. */
  private followHeader(): void {
    this.isFirst = !this.hasBlock && (this.isPdf || this.style === '');
    this.hasBlock = true;
  }
}
