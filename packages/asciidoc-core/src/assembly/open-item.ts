import { isPlainText } from './paragraph-scope';
import {
  ALL_LISTS,
  blockMacroOf,
  blockTitleOf,
  entryOf,
  isAnyItem,
  isAttributeLine,
  isIndented,
  isLineComment,
  isLiteralInItem,
  itemOf,
  NESTABLE_LISTS,
  siblingItem,
  type ItemLine,
} from '../reader/line-grammar';

/** What of a text a line of an item is. */
type TextLine = 'none' | 'first' | 'attributed' | 'more' | 'term' | 'bare';

/**
 * Follows the outermost item of a list line by line, for as long as Asciidoctor reads lines for it before it parses any
 * of them (`Parser.readLinesForListItem`). The block reader takes an item whole (`reader/list-item-lines.ts`); here the
 * lines come one at a time, as an include is put in its place only when the walk gets to it.
 */
export class OpenItem {
  /** What the last line of the item is, or that two or more blank ones stand above. */
  private above: 'text' | 'joint' | 'blank' | 'blanks' = 'text';
  /** What the `+` above does: nothing, join the next block, or nothing any more because there was a second one. */
  private continuation: 'none' | 'joins' | 'frozen' = 'none';
  private hasNestedList = false;
  private hasText: boolean;
  /** The last line belongs to an indented paragraph, which holds any line up to a blank one or a `+`. */
  private isIndented = false;
  /**
   * What the last line is, comments aside: the `first` line of a text, which goes on below attributes and is
   * `attributed` there; another line, up to attributes; the text of a `term`, below which a block may start; or a
   * `bare` term, which waits for its text.
   */
  private text: TextLine;
  /** The item is a term or holds one, whose items block attributes end with it. */
  private hasTerm: boolean;
  /** The line that closes the delimited block joined to the item that the next line stands in. */
  private closing: string | null = null;
  /** Attributes stand right above, which belong to the item only if an item of another list follows. */
  private isHeld = false;

  /**
   * Starts below the first line of an item.
   *
   * @param item - What starts the item.
   * @param isPdf - Whether Asciidoctor reads it, and not Asciidoctor.js.
   */
  constructor(private readonly item: ItemLine, private readonly isPdf: boolean) {
    this.hasText = item.start !== -1;
    this.hasTerm = item.type === 'dlist';
    this.text = this.textOf(item);
  }

  /**
   * An item that goes on from here by itself.
   *
   * @returns An item whose reading leaves this one where it is.
   */
  copy(): OpenItem {
    return Object.assign(new OpenItem(this.item, this.isPdf), this);
  }

  /**
   * Whether the next line is text of the item even if it looks like an attribute entry.
   *
   * @returns `false` as well where that is not certain.
   */
  isInText(): boolean {
    return this.closing === null && this.text !== 'none' && this.text !== 'term';
  }

  /**
   * Moves past a line.
   *
   * @param line - The line, without the blanks at its end.
   * @param closing - The line that closes the delimited block this one opens where a block may start, or null.
   * @returns This item when the line belongs to it, another one when the line starts the next of the list, or null.
   */
  read(line: string, closing: string | null): OpenItem | null {
    if (this.closing !== null) {
      if (line === this.closing) this.closing = null;
      return this;
    }
    if (!isLineComment(line)) this.text = this.textBelow(line, closing !== null);
    const isInIndented = this.isIndented && line !== '' && line !== '+';
    const next = isInIndented && this.item.type !== 'dlist' ? null : siblingItem(line, this.item.type, this.item.marker);
    if (next !== null) return new OpenItem(next, this.isPdf);
    if (isInIndented) return this;
    this.isIndented = false;
    if (!this.isHeld) return this.readOn(line, closing);
    if (line === '' || isAttributeLine(line)) return this.goOn(line);
    if (closing !== null || !isAnyItem(line)) return null;
    this.isHeld = false;
    return this.readOn(line, closing);
  }

  /** Moves past a line that is not held back by what stands above it, and starts no item of this list. */
  private readOn(line: string, closing: string | null): OpenItem | null {
    if (this.above === 'joint') {
      if (this.continuation === 'none') this.continuation = 'joins';
      this.hasText = true;
      if (line === '+') {
        this.continuation = 'frozen';
        return this;
      }
    }
    // A second blank line undoes a `+`, but only for the line that comes next.
    if (this.above === 'blanks' && line !== '') return this.readBelowBlank(line);
    const isJoined = this.continuation === 'joins';
    if (closing !== null) return isJoined ? this.openJoined(line, closing) : null;
    if (line === '') return this.goOn(line);
    return isJoined ? this.readJoined(line) : this.readText(line);
  }

  private openJoined(line: string, closing: string): OpenItem {
    this.closing = closing;
    this.continuation = 'none';
    return this.goOn(line);
  }

  private readText(line: string): OpenItem | null {
    if (this.item.type === 'dlist' && isAttributeLine(line)) {
      this.isHeld = true;
      return this.goOn(line);
    }
    if (this.above === 'blank') return this.readBelowBlank(line);
    this.hasText = true;
    this.noteNestedList(line);
    return this.goOn(line);
  }

  /** What a line that starts an item is of a text. */
  private textOf(item: ItemLine): 'first' | 'more' | 'term' | 'bare' {
    if (item.type !== 'dlist') return this.hasTerm ? 'more' : 'first';
    this.hasTerm = true;
    return item.start === -1 ? 'bare' : 'term';
  }

  private textBelow(line: string, isFence: boolean): TextLine {
    const item = itemOf(line, ALL_LISTS);
    if (item !== null) return this.textOf(item);
    if (line === '') return this.text === 'bare' ? 'bare' : 'none';
    if (isAttributeLine(line)) return this.text === 'first' || this.text === 'attributed' ? 'attributed' : 'none';
    // A second `+` in a row is text.
    const isJoint = line === '+' && this.above !== 'joint' && this.text !== 'attributed';
    const isMacro = this.text !== 'more' && blockMacroOf(line) !== null;
    if (isFence || isJoint || isMacro) return 'none';
    return isPlainText(line) || this.isInText() ? 'more' : 'none';
  }

  private goOn(line: string): OpenItem {
    if (line === '') this.above = this.above.startsWith('blank') ? 'blanks' : 'blank';
    else this.above = line === '+' ? 'joint' : 'text';
    return this;
  }

  private readJoined(line: string): OpenItem {
    if (this.isLiteral(line)) this.isIndented = true;
    else if (blockTitleOf(line) !== null || isAttributeLine(line) || entryOf(line) !== null) return this.goOn(line);
    else if (!this.hasNestedList) this.noteNestedList(line);
    this.continuation = 'none';
    return this.goOn(line);
  }

  /** Asciidoctor.js takes a line with an odd break in it for no indented paragraph. */
  private isLiteral(line: string): boolean {
    return this.isPdf ? isIndented(line) : isLiteralInItem(line);
  }

  /** Below a blank line only a nested list or an indented paragraph still belong to an item that has a text. */
  private readBelowBlank(line: string): OpenItem | null {
    if (line === '+') return this.goOn(line);
    if (!this.hasText) this.hasText = true;
    else if (this.noteNestedList(line)) return this.goOn(line);
    else if (this.isLiteral(line)) this.isIndented = true;
    else return null;
    return this.goOn(line);
  }

  /** Notes that a line starts a nested list. A term without a text of its own leaves the item waiting for one. */
  private noteNestedList(line: string): boolean {
    const nested = itemOf(line, NESTABLE_LISTS);
    if (nested === null) return false;
    this.hasNestedList = true;
    if (nested.type === 'dlist' && nested.start === -1) this.hasText = false;
    return true;
  }
}
