/**
 * Follows the header of a document. Right under its title Asciidoctor reads the author, then the revision, so
 * neither line opens a paragraph that takes in a section title below it.
 */
import { BYTE_ORDER_MARK } from '../reader/source-line';
import { BLOCK_ATTRIBUTES_RE, IN_ANY_HEADER_RE, isBoundaryBlockConstruct, UNSTYLED_ATTRIBUTES_RE } from './grammar';

/** An entry that says what kind of document this is. */
const DOCTYPE_RE = /^:doctype:[ \t]+(\S+)[ \t]*$/;

/** The fence of a comment block, which a header may hold. */
const COMMENT_FENCE_RE = /^\/{4,}$/;

/** The title of a block, which may stand above the title of the document. */
const BLOCK_TITLE_RE = /^\.[^\s.]/;

/** Where a line stands to the header: above the title, where the author or then the revision is told, or past both. */
type HeaderPlace = 'aboveTitle' | 'author' | 'revision' | 'over';

/** Tells the author and revision lines from the first lines of paragraphs. */
export class HeaderScope {
  private place: HeaderPlace = 'aboveTitle';
  /** How many lines right below the title are the author and the revision, whatever they look like. */
  private linesLeft = 0;
  private statedDoctype: string | undefined;
  private hasTitle = false;
  /** Whether no entry of the header can follow. They may still do so below the revision. */
  private isClosed = false;

  /**
   * A follower of its own that starts where this one is.
   *
   * @returns A follower whose reading leaves this one where it is.
   */
  copy(): HeaderScope {
    return Object.assign(new HeaderScope(), this);
  }

  /**
   * Whether the author is still to come below the document title.
   *
   * @returns `true` right under the title, entries and comments between them left out.
   */
  isAuthorNext(): boolean {
    return this.place === 'author';
  }

  /**
   * Whether the document title is still to come.
   *
   * @returns `true` until a title or a block is read.
   */
  isTitleNext(): boolean {
    return this.place === 'aboveTitle';
  }

  /**
   * Whether the header has ended, below which an entry no longer changes the kind of the document.
   *
   * @returns `true` below the first block, or below the blank line under the title.
   */
  isOver(): boolean {
    return this.isClosed;
  }

  /**
   * The kind of document the header names.
   *
   * @returns The value of its last `:doctype:` entry, or undefined without one.
   */
  doctype(): string | undefined {
    return this.statedDoctype;
  }

  /**
   * Takes in a line outside every block and paragraph.
   *
   * @param line - The line, without its newline.
   * @returns Whether it stands for the author or the revision, so that brackets in it are no attributes of a block.
   */
  takesLine(line: string): boolean {
    if (this.linesLeft === 0 || IN_ANY_HEADER_RE.test(line)) return false;
    this.linesLeft -= 1;
    return true;
  }

  /** Takes in a blank line, which ends a header but may stand above its title. */
  readBlank(): void {
    this.linesLeft = 0;
    if (this.hasTitle) this.close();
  }

  /**
   * Takes in the opening fence of a block.
   *
   * @param fence - The fence without trailing whitespace.
   */
  readFence(fence: string): void {
    if (COMMENT_FENCE_RE.test(fence)) return;
    this.close();
    this.linesLeft = 0;
  }

  /**
   * Takes in a title.
   *
   * @param isDocumentLevel - Whether it has the level of a document's title, and stands for no discrete heading.
   */
  readTitle(isDocumentLevel: boolean): void {
    // A second title right under the first is the other of two that a condition chooses between.
    this.place = isDocumentLevel && (this.place === 'aboveTitle' || this.place === 'author') ? 'author' : 'over';
    this.linesLeft = this.place === 'author' ? 2 : 0;
    this.hasTitle = true;
    this.isClosed = this.place === 'over';
  }

  /**
   * Takes in a line outside every block and paragraph, before it is read as a title: Asciidoctor takes whatever
   * stands under the author for the revision, a title too.
   *
   * @param line - The line, neither blank nor a fence.
   * @returns Whether the line is the revision.
   */
  readRevision(line: string): boolean {
    if (this.isClosed) return false;
    if (isBoundaryBlockConstruct(line)) {
      this.readConstruct(line.startsWith(BYTE_ORDER_MARK) ? line.slice(1) : line);
      return false;
    }
    if (this.place !== 'revision') return false;
    this.place = 'over';
    return true;
  }

  /**
   * Takes in a line of text that starts a block of its own unless it is the author.
   *
   * @returns Whether the line is the author.
   */
  readText(): boolean {
    const isAuthor = this.place === 'author';
    if (isAuthor) this.place = 'revision';
    else this.close();
    return isAuthor;
  }

  /** Takes in an entry, a comment, a directive, or the attributes or title of a block. */
  private readConstruct(line: string): void {
    this.statedDoctype = DOCTYPE_RE.exec(line)?.[1] ?? this.statedDoctype;
    if (IN_ANY_HEADER_RE.test(line)) return;
    if (this.place === 'aboveTitle' && UNSTYLED_ATTRIBUTES_RE.test(line)) return;
    // Below other attributes a title is no document's, but the entries among them still belong to the header, and
    // under the title such a line is the author or the revision.
    const isOfBlock = BLOCK_ATTRIBUTES_RE.test(line) || BLOCK_TITLE_RE.test(line);
    const staysOpen = isOfBlock && (!this.hasTitle || this.place !== 'over');
    this.place = 'over';
    this.isClosed = !staysOpen;
  }

  private close(): void {
    this.place = 'over';
    this.isClosed = true;
  }
}
