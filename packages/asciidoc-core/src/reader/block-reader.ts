import { bibliographyIdOf } from './anchor-labels';
import { BlockAttributes } from './block-attributes';
import { BlockStarter } from './block-starter';
import { ADMONITIONS, isParagraphStyle, TEXT, TEXT_BLOCKS, VERBATIM_STYLES } from './block-styles';
import { BlockText } from './block-text';
import type { DocumentAttributes, TextStart } from './document-attributes';
import { HeaderReader } from './header-reader';
import { Introductions } from './introductions';
import {
  ALL_LISTS,
  blockMacroOf,
  fenceOf,
  isBreak,
  isIndented,
  itemOf,
  siblingItem,
  titleOf,
  type BlockMacro,
  type Fence,
  type ItemLine,
} from './line-grammar';
import { LineList, LineReader } from './line-reader';
import { LinesAboveReader, type DocumentContext } from './lines-above';
import { TitleReader, type TitleAhead } from './title-reader';
import { takeItemLines } from './list-item-lines';
import { Nesting } from './nesting';
import { noteUses } from './noted-text';
import { ParagraphReader, type ParagraphPosition } from './paragraph-reader';
import { Preamble } from './preamble';
import type { PreprocessorContext } from './preprocessor';
import { countFootnotes } from './section-id';
import { isBlank, partOf, type SourceLine } from './source-line';
import { NORMAL_SUBSTITUTIONS } from './substitutions';
import { TableReader } from './table-reader';
import type { ValuesAhead } from './text-body';

/** What became of the lines at a block: a paragraph, which a list item can take into its text, another block, or none. */
type ReadBlock = 'paragraph' | 'other' | null;

const ANYWHERE: ParagraphPosition = { isTextOnly: false, list: null, isFolded: false };

/** Everything the reading of one document needs. */
export interface BlockReaderContext extends PreprocessorContext, DocumentContext {
  /** How deep in other blocks the document stands. */
  readonly depth: number;
  /** For a cell of a table, the attributes the text around it sees, where counters in the text of the cell count. */
  readonly shownAround?: DocumentAttributes;
  /** What the text starts with in a file that is read alone, where that is not what conditions start with. */
  readonly startInText?: TextStart;
  /** What the render carries out before the text of the document, where an earlier reading has found it. */
  readonly ahead?: ValuesAhead | null;
}

/** What the blocks read so far leave for those below them, besides the attributes conditions see. */
export interface BodyState {
  /** The attributes as shown text sees them. */
  readonly shown: DocumentAttributes;
  /** The parts of a book that can still have an introduction. */
  readonly introductions: Introductions;
  /** What stands above the first section. */
  readonly preamble: Preamble;
}

/** Whether to stop reading at a place between two blocks that stand in no other one. */
export type StopCheck = (state: BodyState) => boolean;

const NEVER: StopCheck = () => false;

/** What a delimited block is: what its fence says, or the style above it where such a fence can have it. */
function contextOf(fence: Fence, style: string | null): string {
  if (style === null) return fence.context;
  if (fence.styles.has(style)) return style;
  return ADMONITIONS.has(style) && fence.styles.has('admonition') ? 'admonition' : fence.context;
}

/**
 * Reads the blocks of a document in the order and with the steps of Asciidoctor (`Parser`). It keeps no tree: what it
 * finds goes to the recorder.
 */
export class BlockReader {
  private readonly linesAbove: LinesAboveReader;
  private readonly titles: TitleReader;
  private readonly text: BlockText;
  private readonly starter: BlockStarter;
  private readonly paragraphs: ParagraphReader;
  private readonly tables: TableReader;
  private readonly nesting: Nesting;
  private introductions = new Introductions(false, false);
  private preamble = new Preamble(false, false);
  /** What decides whether a cell has a table of contents of its own. */
  private readonly found = { section: false, preamble: false, macro: false };

  /**
   * Gets ready for one document.
   *
   * @param context - Its attributes, where to note what is found, and how includes are resolved.
   */
  constructor(private readonly context: BlockReaderContext) {
    this.linesAbove = new LinesAboveReader(context);
    this.titles = new TitleReader(context);
    this.text = new BlockText(context);
    this.starter = new BlockStarter(context, this.text, this.linesAbove);
    this.nesting = new Nesting(context.depth);
    this.paragraphs = new ParagraphReader(context, this.text, this.starter, (lines) => this.readBlocks(lines));
    this.tables = new TableReader(context, this.text, this.nesting, (lines, start) => {
      const reader = new BlockReader({ ...context, ...start, isNested: true, depth: this.nesting.depth });
      return reader.readDocument(new LineReader(new LineList(lines)), true);
    });
  }

  /**
   * Reads a whole document (`Parser.parse`).
   *
   * @param reader - Hands out its lines.
   * @param hasHeader - False for a chapter by itself, which stands below the header of another file.
   * @param isEnd - Asked at each place between two blocks, but not in the header.
   * @returns The attributes its text sees at the end.
   */
  *readDocument(reader: LineReader, hasHeader: boolean, isEnd: StopCheck = NEVER): Generator<void, DocumentAttributes> {
    const { attributes, recorder, isNested } = this.context;
    const { above, title: headerTitle, hasTitle } = hasHeader
      ? new HeaderReader(this.context, this.linesAbove, this.titles).read(reader)
      : { above: new BlockAttributes(), hasTitle: true, title: [] };
    above.entries.length = 0;
    this.startText(headerTitle);
    const isBook = attributes.doctype === 'book';
    this.introductions = new Introductions(isBook, hasTitle);
    this.preamble = new Preamble(isBook, hasTitle);
    const placement = attributes.contentsPlacement;
    if (!isNested) recorder.contentsPlacement = placement;
    // Below the name of a man page without a title, a line is looked at as a title before it is as what stands above a block.
    const title = attributes.doctype === 'manpage' && !hasTitle ? this.titles.titleAhead(reader, above) : null;
    yield* this.readBody(reader, title === null ? above : this.startSection(reader, title, above), isEnd);
    if (isNested && this.hasContents(placement)) recorder.noteContentsInCell();
    this.text.countNow();
    return this.text.shown;
  }

  /** Ends the header, and lets the text see what it has set. */
  private startText(headerTitle: readonly SourceLine[]): void {
    const { attributes, shownAround = null, ahead = null, startInText = null } = this.context;
    attributes.endHeader(ahead);
    const shown = attributes.forText(shownAround, ahead, startInText);
    this.text.shown = shown;
    shown.inImageTitles.carryOut(headerTitle);
    if (headerTitle.length > 0) this.text.countLater(headerTitle);
    this.linesAbove.placeImages(shown);
  }

  /** Whether a cell has a table of contents of its own. */
  private hasContents(placement: DocumentAttributes['contentsPlacement']): boolean {
    if (placement === null || !this.found.section) return false;
    return placement === 'auto' || this.found[placement];
  }

  /**
   * Goes on at a place between two blocks where another one was.
   *
   * @param reader - Stands at that place.
   * @param state - What the blocks above it have left.
   * @param isEnd - Asked at each such place, that one included.
   * @returns The attributes the text of the document sees at the end.
   */
  *goOn(reader: LineReader, state: BodyState, isEnd: StopCheck = NEVER): Generator<void, DocumentAttributes> {
    this.text.shown = state.shown;
    this.introductions = state.introductions.copy();
    this.preamble = state.preamble.copy();
    yield* this.readBody(reader, new BlockAttributes(), isEnd);
    return this.text.shown;
  }

  /** Reads the sections and the blocks in them (`Parser.nextSection`), whose nesting nothing here depends on. */
  private *readBody(reader: LineReader, start: BlockAttributes, isEnd: StopCheck): Generator<void, void> {
    let above = start;
    for (;;) {
      const isReady = reader.skipsBlankLines();
      this.showEntries(above, isReady);
      if (above.isEmpty && isEnd(this.state)) return;
      if (this.context.pace.isDue()) yield;
      if (!isReady) continue;
      const next = this.linesAbove.readOn(reader, above);
      if (next === null) continue;
      if (next === undefined) break;
      const title = this.titles.titleAhead(reader, above);
      if (title !== null) above = this.startSection(reader, title, above);
      else if (yield* this.readsBodyBlock(reader, above, next)) above = new BlockAttributes();
    }
    if (this.preamble.end()) this.notePreamble();
    this.keepWaiting(above);
  }

  /** What the blocks so far leave for those below. */
  private get state(): BodyState {
    return { shown: this.text.shown, introductions: this.introductions, preamble: this.preamble };
  }

  /**
   * Lets the text see the entries above a place as soon as nothing else stands there.
   *
   * @param above - What stands above it.
   * @param isReady - False in a long run of blank lines: only the entries stand between the two blocks then.
   */
  private showEntries(above: BlockAttributes, isReady: boolean): void {
    if (!isReady && above.hasOnlyEntries && !this.linesAbove.hasImagesToPlace) this.starter.replayEntries(above);
    // No line above this place waits for the text below it.
    if (above.isEmpty) this.linesAbove.placeImages(this.text.shown);
  }

  /** Reads a block that stands in no other one, and says whether there was one. */
  private *readsBodyBlock(reader: LineReader, above: BlockAttributes, next: SourceLine): Generator<void, boolean> {
    const isOpen = fenceOf(next.text)?.context === 'open' && (above.style === null || above.style === 'open');
    this.introductions.startBlock(above.style);
    this.preamble.startBlock(above.style);
    if ((yield* this.readBlock(reader, above, ANYWHERE, next)) === null) return false;
    this.introductions.endBlock(above.style, isOpen);
    this.preamble.endBlock();
    return true;
  }

  private startSection(reader: LineReader, title: TitleAhead, above: BlockAttributes): BlockAttributes {
    if (this.preamble.startSection()) this.notePreamble();
    this.found.section = true;
    return this.readSectionTitle(reader, title, above);
  }

  private notePreamble(): void {
    this.found.preamble = true;
    this.context.recorder.notePreamble();
  }

  /** Notes what stands above no block, because the text ends. In an include that is not known there is one to it. */
  private keepWaiting(above: BlockAttributes): void {
    if (this.context.recorder.hasUnknown) this.starter.start(above);
    else this.starter.replayEntries(above);
  }

  /** Reads the title of a section (`Parser.initializeSection`). A block title above it goes to the block below it. */
  private readSectionTitle(reader: LineReader, title: TitleAhead, above: BlockAttributes): BlockAttributes {
    const { attributes } = this.context;
    const { style } = above;
    const shifted = Math.max(0, title.level + attributes.levelOffset);
    const isChapter = style === 'abstract' && attributes.doctype === 'book';
    const isSpecial = style !== null && !/^sect\d$/.test(style);
    const lowest = isSpecial ? 1 : 0;
    const level = isChapter ? 1 : Math.max(lowest, shifted);
    this.introductions.startSection(level, style);
    this.starter.start(above, { title: 'below' });
    const { shown } = this.text;
    const use = { role: 'section', level, waiting: shown.inImageTitles } as const;
    const { written: [text] } = this.titles.read(reader, title, above, use);
    if (above.id?.id === '') attributes.carryOutLate(text, shown, false);
    const below = new BlockAttributes();
    below.title = above.title;
    return below;
  }

  /** Reads the blocks between the fences of another, or in a cell or list item (`Parser.parseBlocks`). */
  private *readBlocks(lines: readonly SourceLine[]): Generator<void, void> {
    const reader = this.startNested(lines);
    if (reader === null) return;
    while (reader.peek() !== undefined) yield* this.readBlock(reader, new BlockAttributes());
    this.nesting.leave();
  }

  /** Goes one deeper, where the caller comes back from. Null for lines that stand too deep to be read. */
  private startNested(lines: readonly SourceLine[]): LineReader | null {
    if (!this.nesting.enter()) {
      this.text.mark(lines, 'too-deep');
      return null;
    }
    return new LineReader(new LineList(lines));
  }

  /**
   * Reads one block (`Parser.nextBlock`). What its title sets counts for the conditions below the lines read for it.
   *
   * @param reader - Stands above it, or above the blank lines before it.
   * @param above - What stands above the block. A comment empties it, as what it says is for no block.
   * @param position - Where the block stands.
   * @param next - Its first line, where those above it are read already.
   * @returns What was read, or null for a comment, a dropped macro or the end of the text.
   */
  private *readBlock(
    reader: LineReader,
    above: BlockAttributes,
    position = ANYWHERE,
    next?: SourceLine,
  ): Generator<void, ReadBlock> {
    this.context.pace.count();
    if (this.context.pace.isDue()) yield;
    const read = yield* this.readUntitled(reader, above, position, next);
    if (read !== null) this.endBlock(above);
    return read;
  }

  /** Takes the id of a block, which the blocks in it have got theirs before, and carries out its title. */
  private endBlock({ id, title, notedTitle }: BlockAttributes): void {
    const { attributes, recorder } = this.context;
    if (id !== null) {
      attributes.takeId(id.id);
      recorder.noteId();
    }
    if (title === null) return;
    if (notedTitle !== null) noteUses(notedTitle, recorder.usesIn([title], attributes, NORMAL_SUBSTITUTIONS));
    countFootnotes(title.text, attributes);
    attributes.carryOut([title]);
  }

  private *readUntitled(
    reader: LineReader,
    above: BlockAttributes,
    position: ParagraphPosition,
    next?: SourceLine,
  ): Generator<void, ReadBlock> {
    const skipped = reader.skipBlankLines();
    if (skipped === null) return null;
    const isAdjacent = skipped.length === 0;
    const isTextOnly = position.isTextOnly && isAdjacent;
    const line = next ?? this.linesAbove.read(reader, above, isTextOnly);
    if (line === undefined) {
      if (this.context.recorder.hasUnknown) this.starter.start(above);
      return null;
    }
    reader.take();
    const fence = fenceOf(line.text);
    if (fence !== null) return yield* this.readFenced(reader, line, fence, above);
    const isVerbatim = above.style !== null && VERBATIM_STYLES.has(above.style);
    const read = isVerbatim ? undefined : this.readOneLiner(line, above, isTextOnly);
    if (read !== undefined) return read;
    reader.putBack([line]);
    const list = isAdjacent ? position.list : null;
    return yield* this.readFromLine(reader, line, above, { ...position, isTextOnly, list });
  }

  /** Reads a block that starts with a line of its own text: a list, a title of no section or a paragraph. */
  private *readFromLine(
    reader: LineReader,
    line: SourceLine,
    above: BlockAttributes,
    position: ParagraphPosition,
  ): Generator<void, ReadBlock> {
    const { style } = above;
    if (style !== null && VERBATIM_STYLES.has(style)) return yield* this.readStyled(reader, above, style);
    const item = itemOf(line.text, ALL_LISTS);
    if (item !== null) {
      this.starter.start(above);
      yield* this.readList(reader, line, item, item.type === 'ulist' && this.isBibliography(style));
      return 'other';
    }
    if (this.readsDiscreteTitle(reader, line, above)) return 'other';
    if (style !== null && isParagraphStyle(style)) return yield* this.readStyled(reader, above, style);
    return yield* this.paragraphs.read(reader, line, above, position);
  }

  /** Whether the items of a list are those of a bibliography, by the style above it or above its section. */
  private isBibliography(style: string | null): boolean {
    if (style !== null) return style === 'bibliography';
    return this.introductions.isInBibliography && this.nesting.isOutermost;
  }

  /** Reads a break or a block macro; undefined for a line that is neither. */
  private readOneLiner(line: SourceLine, above: BlockAttributes, isTextOnly: boolean): ReadBlock | undefined {
    const { recorder } = this.context;
    const { text } = line;
    if (isBreak(text) && (!isTextOnly || isIndented(text))) {
      recorder.mark(line, 'break');
      this.starter.start(above, { title: 'hidden-with-id' });
      return 'other';
    }
    const macro = isIndented(text) ? null : blockMacroOf(text);
    return macro === null ? undefined : this.readMacro(line, macro, above);
  }

  private readMacro(line: SourceLine, macro: BlockMacro, above: BlockAttributes): ReadBlock {
    const { attributes, recorder } = this.context;
    recorder.mark(line, 'macro');
    // What its list sets and counts, its target sees.
    recorder.addUses(line, attributes, [partOf(line, macro.start), partOf(line, 0, macro.start)]);
    above.addMacroList(line, macro.start, line.text.slice(macro.start, -1), attributes);
    if (macro.name === 'toc' && above.id === null) {
      this.found.macro = true;
      if (!this.context.isNested) recorder.noteContentsMacro();
    }
    if (macro.target.includes('{') && attributes.substituteOrDrop(macro.target) === null) {
      above.clear();
      return null;
    }
    const isLeftOut = macro.name === 'toc' && !(attributes.has('toc') && attributes.get('toc-placement') === 'macro');
    if (macro.name === 'image') this.starter.startImage(line, macro, above);
    else this.starter.start(above, { title: isLeftOut ? 'hidden-with-id' : 'shown' });
    return 'other';
  }

  private readsDiscreteTitle(reader: LineReader, line: SourceLine, above: BlockAttributes): boolean {
    if (above.style !== 'discrete' && above.style !== 'float') return false;
    const below = reader.peekBelow();
    const title = titleOf(line.text, below?.text);
    if (title === null) return false;
    this.starter.start(above, { title: 'hidden' });
    above.title = null;
    let shown: TitleAhead = { ...title, line };
    if (below !== undefined && title.level > 0) {
      reader.take();
      const first = reader.putBackAbove([line], below);
      // Above an escaped directive the line has lost its first character, and so the title a level.
      shown = { ...title, ...titleOf(first.text, below.text), line: first };
    }
    const level = Math.max(0, shown.level + this.context.attributes.levelOffset);
    this.titles.read(reader, shown, above, { role: 'discrete', level });
    return true;
  }

  /** Reads a paragraph that is a block of another kind by the style above it (`Parser.buildBlock` without a terminator). */
  private *readStyled(reader: LineReader, above: BlockAttributes, style: string): Generator<void, ReadBlock> {
    if (style === 'comment') {
      const { lines } = yield* this.paragraphs.take(reader, null, { isAsWritten: true });
      this.context.recorder.markAll(lines, 'comment');
      above.clear();
      return null;
    }
    const { lines } = VERBATIM_STYLES.has(style)
      ? yield* reader.takeUntilInSteps({ stopsAtJoint: true, keepsComments: true, takesBlank: true })
      : yield* this.paragraphs.take(reader, null);
    yield* this.readContent(style, above, () => {
      if (style === 'quote' || style === 'verse') this.text.addAttribution(above);
      return this.text.add(lines, TEXT_BLOCKS.get(style) ?? TEXT, above.get('subs'));
    });
    return 'other';
  }

  // ── Delimited blocks ──────────────────────────────────────────────────────

  private *readFenced(reader: LineReader, line: SourceLine, fence: Fence, above: BlockAttributes): Generator<void, ReadBlock> {
    const { recorder } = this.context;
    const context = contextOf(fence, above.style);
    const isComment = context === 'comment';
    const { lines, comments, last } = yield* reader.takeUntilInSteps({
      terminator: fence.terminator,
      isAsWritten: isComment,
      keepsComments: context !== 'table',
    });
    recorder.addFenced(line, fence, last);
    if (context === 'table') recorder.addTable(lines, last);
    recorder.markAll(comments, 'comment');
    for (const fenceLine of [line, last]) recorder.mark(fenceLine, isComment ? 'comment' : 'fence');
    if (isComment) {
      recorder.markAll(lines, 'comment');
      above.clear();
      return null;
    }
    yield* this.readContent(context, above, () => {
      if (context === 'quote' || context === 'verse') this.text.addAttribution(above);
      if (context === 'table') return this.tables.read(lines, fence.terminator, above.values);
      const content = TEXT_BLOCKS.get(context);
      return content === undefined ? this.readBlocks(lines) : this.text.add(lines, content, above.get('subs'));
    });
    return 'other';
  }

  /** Reads what stands in a block that may be left out as a whole. Entries above such a block still count. */
  private *readContent(kind: string, above: BlockAttributes, read: () => Generator<void, void>): Generator<void, void> {
    const { recorder } = this.context;
    // The first line of the item it stands in is not part of it.
    this.text.endItem();
    const point = recorder.checkpoint();
    this.starter.start(above, { title: kind === 'pass' ? 'hidden-with-id' : 'shown' });
    const isLeftOut = this.introductions.leavesOut(kind, !this.nesting.isOutermost);
    const around = this.text.shown;
    if (isLeftOut) this.text.shown = around.copy();
    yield* read();
    if (!isLeftOut) return;
    this.text.shown = around;
    recorder.hideMarkupSince(point);
    recorder.hideAnchorsSince(point);
  }

  // ── Lists ─────────────────────────────────────────────────────────────────

  /** Reads a list from its first item on (`Parser.parseList`, `parseDescriptionList`, `parseCalloutList`). */
  private *readList(reader: LineReader, first: SourceLine, firstItem: ItemLine, isBibliography: boolean): Generator<void, void> {
    const { type, marker } = firstItem;
    const goesOn = type === 'ulist' || type === 'olist';
    let line = first;
    for (let item: ItemLine | null = firstItem; item !== null; ) {
      yield* this.readItem(reader, line, item, isBibliography);
      if (goesOn) reader.skipBlankLines();
      const next = reader.peek();
      if (next === undefined || isBlank(next)) return;
      line = next;
      item = type === 'dlist' ? siblingItem(next.text, type, marker) : itemOf(next.text, [type]);
    }
  }

  /** Reads an item with everything that belongs to it (`Parser.parseListItem`). */
  private *readItem(reader: LineReader, line: SourceLine, item: ItemLine, isBibliography: boolean): Generator<void, void> {
    const { recorder, pace } = this.context;
    pace.count();
    if (pace.isDue()) yield;
    reader.take();
    recorder.mark(line, item.type === 'dlist' ? 'term' : 'item');
    if (item.term === undefined) this.noteAnchorOfItem(line, item, isBibliography);
    else yield* this.readTerm(line, item.term);
    if (item.start !== -1) this.text.startItem(partOf(line, item.start));
    const below = this.startNested(yield* takeItemLines(reader, item, recorder, pace));
    if (below !== null) {
      yield* this.readItemBlocks(below, item);
      this.nesting.leave();
    }
    this.text.endItem();
  }

  private noteAnchorOfItem(line: SourceLine, { start }: ItemLine, isBibliography: boolean): void {
    const text = line.text.slice(start);
    if (!isBibliography) {
      this.text.noteLeadingAnchor(line, text);
      return;
    }
    const id = bibliographyIdOf(text);
    if (id !== null) this.context.recorder.addTaken(id, line);
  }

  private *readTerm(line: SourceLine, { start, end }: NonNullable<ItemLine['term']>): Generator<void, void> {
    yield* this.text.addEarly([partOf(line, start, end)]);
    this.text.noteLeadingAnchor(line, line.text.slice(start, end), true);
  }

  private *readItemBlocks(reader: LineReader, item: ItemLine): Generator<void, void> {
    const comments = reader.takeLineComments();
    const next = reader.peek();
    if (next === undefined) {
      this.context.recorder.markAll(comments, 'comment');
      return;
    }
    reader.putBack(comments);
    const isAdjacent = next.text !== '';
    let isTextOnly = item.type === 'dlist' ? item.start === -1 : isAdjacent;
    for (let hasBlock = false; reader.peek() !== undefined; isTextOnly = false) {
      const position: ParagraphPosition = { isTextOnly, list: item.type, isFolded: isAdjacent && !hasBlock };
      const read: ReadBlock = yield* this.readBlock(reader, new BlockAttributes(), position);
      hasBlock ||= read !== null;
    }
  }
}
