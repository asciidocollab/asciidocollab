import { anchorsIn, bibliographyIdOf, leadingAnchorOf } from './anchor-labels';
import { BlockAttributes } from './block-attributes';
import { ADMONITIONS, isParagraphStyle, VERBATIM_STYLES } from './block-styles';
import { IMAGE_FOLDER } from './attribute-uses';
import type { DocumentAttributes, TextStart } from './document-attributes';
import { asShown } from './entities';
import { setsSomething } from './replaced-references';
import type { ValuesAhead } from './text-body';
import { LINES_AS_CELL } from './document-parts';
import type { FileStarts } from './file-starts';
import { HeaderReader } from './header-reader';
import { Introductions } from './introductions';
import { ALL_LISTS, blockMacroOf, fenceOf, isAnyItem, isAttributeLine, isBreak, isIndented, itemOf, siblingItem, titleOf, type BlockMacro, type Fence, type ItemLine, type ListType } from './line-grammar';
import { LineList, LineReader, type LineLimit, type TakenLines } from './line-reader';
import { LinesAboveReader, type TitleAhead, type DocumentContext } from './lines-above';
import { takeItemLines } from './list-item-lines';
import { Preamble } from './preamble';
import { Preprocessor, type PreprocessorContext } from './preprocessor';
import { countFootnotes } from './section-id';
import { isBlank, partOf, type SourceLine } from './source-line';
import { ASKED_FOR_ID, MAX_COPIED_LINES } from './spent';
import { inOneGo, inParts, Pace } from './steps';
import { noteUses, type TextToNote } from './noted-text';
import { placeOf, type LineKind } from './structure';
import { BASIC_SUBSTITUTIONS, NORMAL_SUBSTITUTIONS, resolveSubstitutions, VERBATIM_SUBSTITUTIONS, type Substitution } from './substitutions';
import { readTableCells, type TableCell } from './table-cells';

/** How deep blocks, list items and cells may stand in each other. What stands deeper is not read. */
const MAX_NESTING = 200;

/** What became of the lines at a block: a paragraph, which a list item can take into its text, another block, or none. */
type ReadBlock = 'paragraph' | 'other' | null;

/** How a block starts. */
interface BlockStart {
  /** Whether the render shows the title above it, or gives it to the block below. Of some blocks it writes the id neither. */
  readonly title?: 'shown' | 'hidden' | 'hidden-with-id' | 'below';
  /** Whether it is part of the item above it, so that nothing above it counts. */
  readonly isFolded?: boolean;
  /** What its title sees; what conditions see by default. */
  readonly seenByTitle?: DocumentAttributes;
}

/** Where a block stands, as far as it changes how it is read. */
interface BlockPosition {
  /** Right under a list item without a text so far, where nearly everything is that text. */
  readonly isTextOnly: boolean;
  /** The kind of the list whose item the block stands in. */
  readonly list: ListType | null;
  /** Whether a paragraph becomes part of the text of the list item. */
  readonly isFolded: boolean;
}

const ANYWHERE: BlockPosition = { isTextOnly: false, list: null, isFolded: false };

const ADMONITION_START = /^(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION):[ \t]+/;

/** What the lines of a block are, and what is usually done to their text. */
type TextContent = readonly [kind: LineKind, usual: readonly Substitution[]];

const TEXT: TextContent = ['text', NORMAL_SUBSTITUTIONS];
const CODE: TextContent = ['verbatim', VERBATIM_SUBSTITUTIONS];
const FORMULA: TextContent = ['passthrough', BASIC_SUBSTITUTIONS];

/** The blocks whose lines are not read as blocks themselves. */
const TEXT_BLOCKS: ReadonlyMap<string, TextContent> = new Map([
  ['listing', CODE], ['source', CODE], ['literal', CODE], ['fenced_code', CODE], ['verse', ['verbatim', NORMAL_SUBSTITUTIONS]], ['pass', ['passthrough', []]], ['stem', FORMULA], ['latexmath', FORMULA], ['asciimath', FORMULA],
]);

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

/** Finds the attribute lists that can give a block an empty id. */
const EMPTY_ID = /^\[.*\bid\s*=/;

/**
 * Reads the blocks of a document in the order and with the steps of Asciidoctor (`Parser`). It keeps no tree: what it
 * finds goes to the recorder.
 */
export class BlockReader {
  private readonly linesAbove: LinesAboveReader;
  private view: DocumentAttributes;
  private depth: number;
  private introductions = new Introductions(false, false);
  private preamble = new Preamble(false, false);
  /** What decides whether a cell has a table of contents of its own. */
  private readonly found = { section: false, preamble: false, macro: false };
  /** The first line of an item, until it is known whether its text goes on below. */
  private readonly itemStart: SourceLine[] = [];
  /** In a cell, the text whose counters count when the cell ends (`Document.resolveAllTexts`). */
  private readonly countedLater: Array<readonly SourceLine[]> = [];

  /**
   * Gets ready for one document.
   *
   * @param context - Its attributes, where to note what is found, and how includes are resolved.
   */
  constructor(private readonly context: BlockReaderContext) {
    this.linesAbove = new LinesAboveReader(context);
    this.view = context.attributes;
    this.depth = context.depth;
  }

  /** The attributes as shown text sees them: an entry counts there only from the block below it on. */
  private get shown(): DocumentAttributes {
    return this.view;
  }

  private set shown(view: DocumentAttributes) {
    this.view = view;
    this.starts?.see(view);
  }

  /** Told where included files start, if anybody wants to know. */
  private get starts(): FileStarts | undefined {
    return this.context.recorder.starts;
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
    const header = hasHeader ? new HeaderReader(this.context, this.linesAbove).read(reader) : { above: new BlockAttributes(), hasTitle: true, title: [] };
    const { above, hasTitle } = header;
    above.entries.length = 0;
    const { shownAround = null, ahead = null, startInText = null } = this.context;
    attributes.endHeader(ahead);
    this.shown = attributes.forText(shownAround, ahead, startInText);
    this.shown.inImageTitles.carryOut(header.title);
    if (isNested && header.title.length > 0) this.countedLater.push(header.title);
    this.linesAbove.placeImages(this.shown);
    const isBook = attributes.doctype === 'book';
    this.introductions = new Introductions(isBook, hasTitle);
    this.preamble = new Preamble(isBook, hasTitle);
    const placement = attributes.contentsPlacement;
    if (!isNested) recorder.contentsPlacement = placement;
    // Below the name of a man page without a title, a line is looked at as a title before it is as what stands above a block.
    const title = attributes.doctype === 'manpage' && !hasTitle ? this.linesAbove.titleAhead(reader, above) : null;
    yield* this.readBody(reader, title === null ? above : this.startSection(reader, title, above), isEnd);
    if (isNested && this.found.section && (placement === 'auto' || (placement !== null && this.found[placement]))) recorder.noteContentsInCell();
    // What counts in the text of items, plain cells and titles in a cell counts for the conditions below its table.
    for (const lines of this.countedLater) attributes.carryOut(lines);
    return this.shown;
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
    this.shown = state.shown;
    this.introductions = state.introductions.copy();
    this.preamble = state.preamble.copy();
    yield* this.readBody(reader, new BlockAttributes(), isEnd);
    return this.shown;
  }

  /** Reads the sections and the blocks in them (`Parser.nextSection`), whose nesting nothing here depends on. */
  private *readBody(reader: LineReader, start: BlockAttributes, isEnd: StopCheck): Generator<void, void> {
    let above = start;
    for (;;) {
      const isReady = reader.skipsBlankLines();
      // In a long run of blank lines the text can see the entries above already: only they stand between the two blocks.
      if (!isReady && above.hasOnlyEntries && !this.linesAbove.hasImagesToPlace) this.replayEntries(above);
      // No line above this place waits for the text below it.
      if (above.isEmpty) this.linesAbove.placeImages(this.shown);
      if (above.isEmpty && isEnd({ shown: this.shown, introductions: this.introductions, preamble: this.preamble })) return;
      if (this.context.pace.isDue()) yield;
      if (!isReady) continue;
      const next = this.linesAbove.readOn(reader, above);
      if (next === null) continue;
      if (next === undefined) break;
      const title = this.linesAbove.titleAhead(reader, above);
      if (title !== null) {
        above = this.startSection(reader, title, above);
        continue;
      }
      const isOpen = fenceOf(next.text)?.context === 'open' && (above.style === null || above.style === 'open');
      this.introductions.startBlock(above.style);
      this.preamble.startBlock(above.style);
      if ((yield* this.readBlock(reader, above, ANYWHERE, next)) !== null) {
        this.introductions.endBlock(above.style, isOpen);
        this.preamble.endBlock();
        above = new BlockAttributes();
      }
    }
    if (this.preamble.end()) this.notePreamble();
    this.keepWaiting(above);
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
    if (this.context.recorder.hasUnknown) this.startBlock(above);
    else this.replayEntries(above);
  }

  /** Lets the text see the entries above a block. */
  private replayEntries(above: BlockAttributes): void {
    for (const entry of above.entries.splice(0)) this.shown.replay(entry);
    this.starts?.replayed();
    this.linesAbove.placeImages(this.shown);
  }

  /** Reads the title of a section (`Parser.initializeSection`). A block title above it goes to the block below it. */
  private readSectionTitle(reader: LineReader, title: TitleAhead, above: BlockAttributes): BlockAttributes {
    const { attributes } = this.context;
    const { style } = above;
    const shifted = Math.max(0, title.level + attributes.levelOffset);
    const isChapter = style === 'abstract' && attributes.doctype === 'book';
    const isSpecial = style !== null && !/^sect\d$/.test(style);
    const level = isChapter ? 1 : Math.max(isSpecial ? 1 : 0, shifted);
    this.introductions.startSection(level, style);
    this.startBlock(above, { title: 'below' });
    const { written: [text] } = this.linesAbove.readTitle(reader, title, above, 'section', level, this.shown.inImageTitles);
    if (above.id?.id === '') attributes.carryOutLate(text, this.shown, false);
    const below = new BlockAttributes();
    below.title = above.title;
    return below;
  }

  /** Reads the blocks between the fences of another, or in a cell or list item (`Parser.parseBlocks`). */
  private *readBlocks(lines: readonly SourceLine[]): Generator<void, void> {
    const reader = this.startNested(lines);
    if (reader === null) return;
    while (reader.peek() !== undefined) yield* this.readBlock(reader, new BlockAttributes());
    this.depth--;
  }

  /** Goes one deeper, where the caller comes back from. Null for lines that stand too deep to be read. */
  private startNested(lines: readonly SourceLine[]): LineReader | null {
    if (this.depth >= MAX_NESTING) {
      this.markText(lines, 'too-deep');
      return null;
    }
    this.depth++;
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
  private *readBlock(reader: LineReader, above: BlockAttributes, position = ANYWHERE, next?: SourceLine): Generator<void, ReadBlock> {
    this.context.pace.count();
    if (this.context.pace.isDue()) yield;
    const read = yield* this.readUntitled(reader, above, position, next);
    // The blocks in it get their ids before it does.
    if (read !== null && above.id !== null) {
      this.context.attributes.takeId(above.id.id);
      this.context.recorder.noteId();
    }
    if (read !== null && above.title !== null) {
      const { attributes, recorder } = this.context;
      if (above.notedTitle !== null) noteUses(above.notedTitle, recorder.usesIn([above.title], attributes, NORMAL_SUBSTITUTIONS));
      countFootnotes(above.title.text, attributes);
      attributes.carryOut([above.title]);
    }
    return read;
  }

  private *readUntitled(reader: LineReader, above: BlockAttributes, position: BlockPosition, next?: SourceLine): Generator<void, ReadBlock> {
    const skipped = reader.skipBlankLines();
    if (skipped === null) return null;
    const isTextOnly = position.isTextOnly && skipped.length === 0;
    const line = next ?? this.linesAbove.read(reader, above, isTextOnly);
    if (line === undefined) {
      if (this.context.recorder.hasUnknown) this.startBlock(above);
      return null;
    }
    reader.take();
    const fence = fenceOf(line.text);
    if (fence !== null) return yield* this.readFenced(reader, line, fence, above);
    const { style } = above;
    if (style === null || !VERBATIM_STYLES.has(style)) {
      const read = this.readOneLiner(line, above, isTextOnly);
      if (read !== undefined) return read;
    }
    reader.putBack([line]);
    if (style !== null && VERBATIM_STYLES.has(style)) return yield* this.readStyled(reader, above, style);
    const item = itemOf(line.text, ALL_LISTS);
    if (item !== null) {
      this.startBlock(above);
      const isBibliography = style === null ? this.introductions.isInBibliography && this.depth === this.context.depth : style === 'bibliography';
      yield* this.readList(reader, line, item, item.type === 'ulist' && isBibliography);
      return 'other';
    }
    if (this.readsDiscreteTitle(reader, line, above)) return 'other';
    if (style !== null && isParagraphStyle(style)) return yield* this.readStyled(reader, above, style);
    return yield* this.readParagraph(reader, line, above, { ...position, isTextOnly, list: skipped.length === 0 ? position.list : null });
  }

  /** Reads a break or a block macro; undefined for a line that is neither. */
  private readOneLiner(line: SourceLine, above: BlockAttributes, isTextOnly: boolean): ReadBlock | undefined {
    const { recorder } = this.context;
    const { text } = line;
    if (isBreak(text) && (!isTextOnly || isIndented(text))) {
      recorder.mark(line, 'break');
      this.startBlock(above, { title: 'hidden-with-id' });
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
    if (macro.name === 'image') this.readImage(line, macro, above);
    else this.startBlock(above, { title: isLeftOut ? 'hidden-with-id' : 'shown' });
    return 'other';
  }

  private readImage(line: SourceLine, { target, start }: BlockMacro, above: BlockAttributes): void {
    const { attributes, recorder, isNested } = this.context;
    const parsed = above.get(IMAGE_FOLDER) ?? attributes.get(IMAGE_FOLDER);
    const { inImageTitles } = this.shown;
    const isLate = above.id?.id === '';
    const title = above.get('reftext') ? null : above.title?.text;
    let timesCalled = 0;
    if (above.id !== null) {
      const times = recorder.noteId();
      if (attributes.takeId(above.id.id, title, times) && !above.get('reftext')) timesCalled = times;
      if (title && setsSomething(title)) this.context.answers.get(times === 1 ? ASKED_FOR_ID.later : ASKED_FOR_ID.first);
    }
    this.startBlock(above, { seenByTitle: isLate ? attributes.inLateTitles : inImageTitles });
    const place = placeOf(line);
    const targetPlace = placeOf(line, start - 1 - target.length, start - 1);
    const inText = this.shown.get(IMAGE_FOLDER) ?? '';
    const inPdf = this.shown.getInPdf(IMAGE_FOLDER) ?? '';
    // The PDF looks for the folder when it is written, and in no attribute of the macro.
    if (place !== null && targetPlace !== null) recorder.add({ type: 'image', place, target, targetPlace, folders: { html: parsed ?? inText, pdf: inPdf } });
    // Its title is not replaced before the whole document is read.
    if (above.title !== null && isLate) attributes.carryOutLate(above.title, this.shown, timesCalled > 0);
    else if (above.title !== null) inImageTitles.carryOut([above.title]);
    // Asciidoctor reads the title each time it asks what the block is called.
    if (above.title !== null && isNested) for (let time = isLate ? timesCalled : 1; time > 0; time--) this.countedLater.push([above.title]);
    above.title = null;
  }

  private readsDiscreteTitle(reader: LineReader, line: SourceLine, above: BlockAttributes): boolean {
    if (above.style !== 'discrete' && above.style !== 'float') return false;
    const below = reader.peekBelow();
    const title = titleOf(line.text, below?.text);
    if (title === null) return false;
    this.startBlock(above, { title: 'hidden' });
    above.title = null;
    let shown: TitleAhead = { ...title, line };
    if (below !== undefined && title.level > 0) {
      reader.take();
      const first = reader.putBackAbove([line], below);
      // Above an escaped directive the line has lost its first character, and so the title a level.
      shown = { ...title, ...titleOf(first.text, below.text), line: first };
    }
    this.linesAbove.readTitle(reader, shown, above, 'discrete', Math.max(0, shown.level + this.context.attributes.levelOffset));
    return true;
  }

  /** Notes what the lines above a block give it, now that it is known to be one. */
  private startBlock(above: BlockAttributes, { title = 'shown', isFolded = false, seenByTitle = this.context.attributes }: BlockStart = {}): void {
    const { recorder, isNested } = this.context;
    if (!isFolded) {
      this.endItemText();
      this.replayEntries(above);
    }
    if (above.id?.place) recorder.add({ type: 'anchor', id: above.id.id, reference: title === 'below' || title === 'hidden' ? null : this.referenceTo(above), place: above.id.place, isTarget: !isFolded && title !== 'hidden-with-id', isNested });
    if (above.title === null || title === 'below') return;
    const written = [above.title];
    const noted = recorder.addMarkup({ substitutions: NORMAL_SUBSTITUTIONS, isNested, written, ...recorder.usesIn(written, seenByTitle, NORMAL_SUBSTITUTIONS, this.shown), ...(isFolded && { lines: [] }) });
    if (noted !== null) noted.isShown = title === 'shown';
    above.notedTitle = noted;
  }

  /** What a cross reference can name a block by besides its id (`AbstractBlock.xreftext`). */
  private referenceTo(above: BlockAttributes): string | null {
    const title = above.title === null ? null : asShown(this.context.attributes.copy().substitute(above.title.text));
    return above.get('reftext') || title;
  }

  // ── Text ──────────────────────────────────────────────────────────────────

  /** Adds a line that says who a quotation is from, with what it uses unless that was noted with the list it stands in. */
  private addSource(line: SourceLine, isNoted: boolean): void {
    const { recorder, isNested, attributes } = this.context;
    const { lines, ...uses } = recorder.usesIn([line], attributes, NORMAL_SUBSTITUTIONS);
    recorder.addMarkup({ lines, substitutions: NORMAL_SUBSTITUTIONS, isNested, written: [line], ...(!isNoted && uses) });
  }

  /** Adds the text of an item, a term or a cell, whose references are replaced ahead of those in paragraphs. */
  private *addEarlyMarkup(lines: readonly SourceLine[], pace = this.context.pace): Generator<void, void> {
    if (this.context.isNested) this.countedLater.push(lines);
    yield* this.context.recorder.addMarkupInSteps(yield* this.readText(lines, NORMAL_SUBSTITUTIONS, this.shown.early, pace), pace);
  }

  /** Adds the text of an item that ends with its first line. One line takes no pause. */
  private endItemText(): void {
    if (this.itemStart.length === 0) return;
    this.context.pace.count();
    inOneGo(this.addEarlyMarkup(this.itemStart.splice(0), new Pace()));
  }

  /** Finds what is shown of a text and what it uses, and carries out what it sets and counts for those who see the same. */
  private *readText(lines: readonly SourceLine[], substitutions: readonly Substitution[], seen: DocumentAttributes, pace: Pace): Generator<void, TextToNote> {
    const { recorder, isNested } = this.context;
    const noted = recorder.usesToNote(this.shown);
    this.starts?.readText(lines, substitutions, seen !== this.shown);
    const shown = yield* seen.carryOutInSteps(lines, substitutions, pace, noted);
    return { lines: shown, substitutions, isNested, written: lines, ...noted.in(lines, seen) };
  }

  private *addText(lines: readonly SourceLine[], [kind, usual]: TextContent, subs: string | undefined): Generator<void, void> {
    const { recorder, pace } = this.context;
    yield* inParts(lines, pace, (part) => { this.markText(part, kind); });
    // A `{set:}` or a counter in a block counts for the text of the blocks below it, and not for conditions. In a title,
    // a list item or the cell of a table it does not, as Asciidoctor replaces their references ahead of all others.
    yield* recorder.addMarkupInSteps(yield* this.readText(lines, resolveSubstitutions(subs, usual), this.shown, pace), pace);
  }

  private markText(lines: readonly SourceLine[], kind: LineKind): void {
    this.context.recorder.markAll(lines.filter((line) => line.text !== ''), kind);
  }

  /** Takes the lines of a paragraph (`Parser.readParagraphLines`). */
  private *takeParagraph(reader: LineReader, list: ListType | null, limit: LineLimit = {}): Generator<void, TakenLines> {
    const stop = (line: SourceLine): boolean =>
      (line.isJoint === true && line.text === '') || fenceOf(line.text) !== null || isAttributeLine(line.text) || (list !== null && isAnyItem(line.text));
    const taken = yield* this.takeLines(reader, { stopsAtJoint: true, stop, ...limit });
    this.context.recorder.markAll(taken.comments, 'comment');
    return taken;
  }

  private *readParagraph(reader: LineReader, first: SourceLine, above: BlockAttributes, { isTextOnly, list, isFolded }: BlockPosition): Generator<void, ReadBlock> {
    if (isIndented(first.text) && above.style !== 'normal') {
      const { lines } = yield* this.takeParagraph(reader, list, { keepsComments: !isTextOnly });
      const isText = isTextOnly || list === 'dlist';
      yield* this.finishParagraph(lines, above, isText ? TEXT : CODE, isText && isFolded);
      return isText ? 'paragraph' : 'other';
    }
    const { lines } = yield* this.takeParagraph(reader, list);
    if (!isTextOnly && (yield* this.readsSpecialParagraph(lines, above))) return 'other';
    yield* this.finishParagraph(lines, above, TEXT, isFolded);
    yield* this.noteAnchors(lines, above);
    return 'paragraph';
  }

  /**
   * Notes the ids of the anchors in a paragraph, and carries out what their labels set and count
   * (`Parser.catalogInlineAnchors`). References in a label are replaced even where those in the text are not, or come later.
   */
  private *noteAnchors(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, void> {
    const { recorder, attributes, pace } = this.context;
    const steps = resolveSubstitutions(above.get('subs'), NORMAL_SUBSTITUTIONS);
    const isReplaced = steps.includes('attributes') && !(steps.includes('macros') && steps.indexOf('macros') < steps.indexOf('attributes'));
    yield* inParts(lines, pace, (part) => {
      for (const line of part) {
        for (const { id, label, written: [start, end] } of anchorsIn(line.text)) {
          if (!isReplaced && label.includes('{')) recorder.addUses(partOf(line, start, end), attributes);
          recorder.addTaken(id, line, asShown(attributes.substitute(label)) || null);
        }
      }
    });
  }

  /** The same for the anchor an item, a term or a cell starts with; one of a term without a label has the text behind it. */
  private noteLeadingAnchor(line: SourceLine | undefined, text = line?.text ?? '', isTerm = false): void {
    const anchor = leadingAnchorOf(text);
    if (line === undefined || anchor === null) return;
    const { attributes, recorder } = this.context;
    const label = attributes.substitute(isTerm && anchor.label === '' ? anchor.behind.trimStart() : anchor.label);
    recorder.addTaken(anchor.id, line, asShown(label) || null);
  }

  private *finishParagraph(lines: readonly SourceLine[], above: BlockAttributes, content: TextContent, isFolded = false): Generator<void, void> {
    this.startBlock(above, { isFolded });
    if (!isFolded) {
      yield* this.addText(lines, content, above.get('subs'));
      return;
    }
    yield* inParts(lines, this.context.pace, (part) => { this.markText(part, 'text'); });
    yield* this.addEarlyMarkup([...this.itemStart.splice(0), ...lines]);
  }

  /** Reads a paragraph that is a block of another kind by how it starts: an admonition, or a quote as in Markdown or in `"`. */
  private *readsSpecialParagraph(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, boolean> {
    const [first, ...others] = lines;
    const label = ADMONITION_START.exec(first.text)?.[0];
    if (label !== undefined) {
      this.context.recorder.mark(first, 'text');
      yield* this.finishParagraph([partOf(first, label.length), ...others], above, TEXT);
      yield* this.noteAnchors(lines, above);
      return true;
    }
    if (first.text.startsWith('> ')) {
      yield* this.readMarkdownQuote(lines, above);
      yield* this.noteAnchors(lines, above);
      return true;
    }
    return first.text.startsWith('"') && (yield* this.readsQuotedParagraph(lines, above));
  }

  private *readMarkdownQuote(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, void> {
    this.startBlock(above);
    this.context.recorder.markAll(lines, 'text');
    const quoted = lines.map((line) => {
      if (line.text === '>') return partOf(line, 1);
      return line.text.startsWith('> ') ? partOf(line, 2) : line;
    });
    const credit = quoted.at(-1);
    const hasCredit = credit?.text.startsWith('-- ') === true;
    yield* this.readBlocks(hasCredit ? quoted.slice(0, -1) : quoted);
    if (credit !== undefined && hasCredit) this.addCredit(credit);
    else this.addAttribution(above, false);
  }

  /** Adds who said it and where, as the list above a quotation has it, whose references are replaced already. */
  private addAttribution(above: BlockAttributes, hasPlaces = true): void {
    for (const line of above.attribution(hasPlaces)) this.addSource(line, true);
  }

  /** Adds who said it, behind the `-- `, whose references the render replaces at once. */
  private addCredit(line: SourceLine): void {
    const credit = partOf(line, 3);
    this.addSource(credit, false);
    this.context.attributes.carryOut([credit]);
  }

  private *readsQuotedParagraph(lines: readonly SourceLine[], above: BlockAttributes): Generator<void, boolean> {
    const credit = lines.at(-1);
    const last = lines.at(-2);
    if (credit === undefined || last === undefined || !credit.text.startsWith('-- ') || !last.text.endsWith('"')) return false;
    this.context.recorder.markAll(lines, 'text');
    const withoutEnd = [...lines.slice(0, -2), partOf(last, 0, last.text.length - 1)];
    yield* this.finishParagraph(withoutEnd.map((line, index) => (index === 0 ? partOf(line, 1) : line)), above, TEXT);
    this.addCredit(credit);
    yield* this.noteAnchors(lines.slice(0, -1), above);
    return true;
  }

  /** Reads a paragraph that is a block of another kind by the style above it (`Parser.buildBlock` without a terminator). */
  private *readStyled(reader: LineReader, above: BlockAttributes, style: string): Generator<void, ReadBlock> {
    if (style === 'comment') {
      const { lines } = yield* this.takeParagraph(reader, null, { isAsWritten: true });
      this.context.recorder.markAll(lines, 'comment');
      above.clear();
      return null;
    }
    const isCode = VERBATIM_STYLES.has(style);
    const { lines } = isCode ? yield* this.takeLines(reader, { stopsAtJoint: true, keepsComments: true, takesBlank: true }) : yield* this.takeParagraph(reader, null);
    yield* this.readContent(style, above, () => {
      if (style === 'quote' || style === 'verse') this.addAttribution(above);
      return this.addText(lines, TEXT_BLOCKS.get(style) ?? TEXT, above.get('subs'));
    });
    return 'other';
  }

  // ── Delimited blocks ──────────────────────────────────────────────────────

  private *takeLines(reader: LineReader, limit: LineLimit): Generator<void, TakenLines> {
    const taken = reader.taking(limit);
    while (!taken.goOn()) yield;
    return taken;
  }

  private *readFenced(reader: LineReader, line: SourceLine, fence: Fence, above: BlockAttributes): Generator<void, ReadBlock> {
    const { recorder } = this.context;
    const { style } = above;
    let context: string = fence.context;
    if (style !== null && fence.styles.has(style)) context = style;
    else if (style !== null && ADMONITIONS.has(style) && fence.styles.has('admonition')) context = 'admonition';
    const isComment = context === 'comment';
    const { lines, comments, last } = yield* this.takeLines(reader, { terminator: fence.terminator, isAsWritten: isComment, keepsComments: context !== 'table' });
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
      if (context === 'quote' || context === 'verse') this.addAttribution(above);
      const content = TEXT_BLOCKS.get(context);
      if (content === undefined) return context === 'table' ? this.readTable(lines, fence, above) : this.readBlocks(lines);
      return this.addText(lines, content, above.get('subs'));
    });
    return 'other';
  }

  /** Reads what stands in a block that may be left out as a whole. Entries above such a block still count. */
  private *readContent(kind: string, above: BlockAttributes, read: () => Generator<void, void>): Generator<void, void> {
    const { recorder, depth } = this.context;
    // The first line of the item it stands in is not part of it.
    this.endItemText();
    const point = recorder.checkpoint();
    this.startBlock(above, { title: kind === 'pass' ? 'hidden-with-id' : 'shown' });
    const isLeftOut = this.introductions.leavesOut(kind, this.depth > depth);
    const around = this.shown;
    if (isLeftOut) this.shown = around.copy();
    yield* read();
    if (!isLeftOut) return;
    this.shown = around;
    recorder.hideMarkupSince(point);
    recorder.hideAnchorsSince(point);
  }

  private *readTable(lines: readonly SourceLine[], fence: Fence, above: BlockAttributes): Generator<void, void> {
    const { recorder, isNested, pace } = this.context;
    this.markText(lines, 'table');
    // The anchors in the row of titles come behind those of all other rows.
    const titles: Array<SourceLine | undefined> = [];
    for (const cell of yield* readTableCells(lines, { attributes: above.values, fence: fence.terminator, isNested, spent: this.context.spent }, pace)) {
      pace.count();
      if (pace.isDue()) yield;
      const point = recorder.checkpoint();
      if (cell.content === 'asciidoc') yield* this.readCopies(cell);
      else if (cell.content !== 'literal') yield* this.readPlainCell(cell);
      if (cell.content === 'text' && (cell.shown > 0 || !cell.isTitle)) {
        const start = cell.lines.find((line) => !isBlank(line));
        if (cell.isTitle) titles.push(start);
        else this.noteLeadingAnchor(start);
      }
      if (cell.shown > 0) continue;
      recorder.hideMarkupSince(point, true);
      recorder.hideAnchorsSince(point);
    }
    for (const start of titles) this.noteLeadingAnchor(start);
  }

  /** Reads the text of a cell. What one says that the render drops counts for no other. */
  private *readPlainCell({ lines, shown }: TableCell): Generator<void, void> {
    const { recorder } = this.context;
    const around = this.shown;
    if (shown === 0) this.shown = around.copy();
    const first = recorder.checkpoint();
    yield* this.addEarlyMarkup(lines);
    // Each copy that is shown counts, and shows the same but for that and for what the first one has set.
    const copies = lines.some(({ text }) => text.includes('{counter')) ? shown : Math.min(shown, lines.some(({ text }) => text.includes('{set:')) ? 2 : 1);
    for (let copy = 1; copy < copies && this.context.spent.copiedLines <= MAX_COPIED_LINES; copy++) {
      this.context.spent.copiedLines += lines.length;
      const shownHere = this.shown.early.carryOut(lines);
      if (copy === 1) recorder.showDropped(first, shownHere);
      if (this.context.isNested) this.countedLater.push(lines);
    }
    this.shown = around;
  }

  /**
   * Reads an AsciiDoc cell once, and again for each copy as far as one counts on from the other. The second is also read
   * where it finds other attributes than the first. What a copy that the render drops says in its text does not count.
   * Asciidoctor.js shows nothing of a cell in a description list, as it forgets to render it; such a cell is read like
   * any other, as Asciidoctor itself shows it.
   */
  private *readCopies({ lines, shown, dropped }: TableCell): Generator<void, void> {
    const { recorder, spent } = this.context;
    const counts = lines.some((line) => line.text.includes('{counter')) || lines[0]?.text.startsWith('include::') === true;
    let copies = counts ? shown + dropped : 1;
    const copiesAround = recorder.copies;
    const first = recorder.checkpoint();
    for (let copy = 0; copy < copies; copy++) {
      if (copy > 0) {
        if (spent.copiedLines > MAX_COPIED_LINES) return;
        spent.copiedLines += lines.length;
        this.starts?.settle();
      }
      const point = recorder.checkpoint();
      const around = this.shown;
      if (copy >= shown) this.shown = around.copy();
      // Copies that are all read the same way are read once here.
      recorder.copies = copiesAround * (copies === 1 ? shown + dropped : 1);
      const leavesOthers = yield* this.readCell(lines);
      recorder.copies = copiesAround;
      this.shown = around;
      if (copies === 1 && shown > 1 && leavesOthers) copies = 2;
      if (copy === 1 && shown > 1) recorder.forgetCopy(point, first);
      else if (copy > 0) recorder.goBackTo(point);
    }
  }

  /** Reads an AsciiDoc cell, which is a document of its own (`Table.Cell`), and says whether the next one finds other attributes. */
  private *readCell(lines: readonly SourceLine[]): Generator<void, boolean> {
    const [first, ...others] = lines;
    if (this.startNested(lines) === null) return false;
    const { recorder, spent, isNested, pace } = this.context;
    let { attributes } = this.context;
    recorder.noteCell();
    pace.count(LINES_AS_CELL);
    if (first !== undefined) {
      // Only the first line of a cell is asked for a directive again, as all lines were when the table was read.
      const start = first.text.includes('::') ? new Preprocessor([first], this.context) : new LineList([first]);
      const read: SourceLine[] = [];
      for (let line = start.next(); line !== undefined; line = start.next()) read.push(line);
      const written = [...read, ...others];
      // Its late titles come before its text as well. What it counts was counted by then, so that the second time is for
      // the values alone.
      const again = !isNested && written.some(({ text }) => EMPTY_ID.test(text)) ? { point: recorder.checkpoint(), around: attributes.copy(), shownAround: this.shown.copy(), spent: { ...spent } } : null;
      attributes = attributes.forCell();
      const readWith = (own: DocumentAttributes, shownAround: DocumentAttributes, ahead: ValuesAhead | null) => new BlockReader({ ...this.context, attributes: own, isNested: true, depth: this.depth, shownAround, ahead }).readDocument(new LineReader(new LineList(written)), true);
      this.starts?.see(attributes);
      const { ahead } = yield* readWith(attributes, this.shown, null);
      if (again !== null && ahead !== null) {
        recorder.goBackTo(again.point);
        this.starts?.readAgain(written);
        Object.assign(spent, again.spent);
        const own = again.around.forCell();
        this.starts?.see(own);
        yield* readWith(own, again.shownAround, ahead);
      }
      this.starts?.see(this.shown);
    }
    this.depth--;
    recorder.noteId();
    return this.context.attributes.leaveCell(attributes);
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
    if (item.term === undefined) {
      const start = line.text.slice(item.start);
      if (isBibliography) {
        const id = bibliographyIdOf(start);
        if (id !== null) recorder.addTaken(id, line);
      } else this.noteLeadingAnchor(line, start);
    } else {
      yield* this.addEarlyMarkup([partOf(line, item.term.start, item.term.end)]);
      this.noteLeadingAnchor(line, line.text.slice(item.term.start, item.term.end), true);
    }
    if (item.start !== -1) this.itemStart.push(partOf(line, item.start));
    const below = this.startNested(yield* takeItemLines(reader, item, recorder, pace));
    if (below !== null) {
      yield* this.readItemBlocks(below, item);
      this.depth--;
    }
    this.endItemText();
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
      const read: ReadBlock = yield* this.readBlock(reader, new BlockAttributes(), { isTextOnly, list: item.type, isFolded: isAdjacent && !hasBlock });
      hasBlock ||= read !== null;
    }
  }
}
