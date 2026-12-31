import { mayHoldImage, NotedUses, type AttributeUse, type UsesOfText } from './attribute-uses';
import type { DocumentAttributes } from './document-attributes';
import type { DocumentPart } from './document-parts';
import { FileOffsets, type FileOffset, type OpenPlace } from './file-offsets';
import { FilePlaces } from './file-places';
import type { FileStarts } from './file-starts';
import type { Fence } from './line-grammar';
import { notedText, textLines, textLinesInSteps, type NotedText, type TextToNote } from './noted-text';
import { placeOf, type TextLine } from './place';
import type { OpenRegion } from './preprocessor';
import type { SourceLine } from './source-line';
import { keepsValues, type Spent } from './spent';
import type { Pace } from './steps';
import type {
  AnchorEvent,
  Changeable,
  FencedBlock,
  HeadingEvent,
  LineKind,
  MarkupText,
  ReadRegion,
  SkippedRegion,
  StructureEvent,
  UseEvent,
} from './structure';
import { readsMarkup, type Substitution } from './substitutions';
import { UnknownIncludes, type KnownOfIncludes } from './unknown-includes';
import { usesOfCopy } from './uses-of-copy';

/** What parts of a document have to know of those above them. */
export interface RecordedState extends KnownOfIncludes {
  /** The included files whose first block has not come yet. */
  readonly waiting: readonly FileOffset[];
}

/** What the page has besides its sections. */
type PartsOfPage = Pick<DocumentPart, 'hasPreamble' | 'hasContentsMacro' | 'hasContentsInCell'>;

const NO_PARTS: PartsOfPage = { hasPreamble: false, hasContentsMacro: false, hasContentsInCell: false };

/** Points in what is recorded, to go back to. */
export interface Checkpoint {
  /** How many there were. */
  readonly events: number;
  /** How many files had been opened. */
  readonly opened: number;
  /** How many changes the level offsets of files had had. */
  readonly offsets: number;
  /** What the page had by then. */
  readonly partsOfPage: PartsOfPage;
  /** How many delimited blocks there were. */
  readonly blocks: number;
  /** How many texts there were. */
  readonly markup: number;
  /** How many there were by then. */
  readonly skippedRegions: number;
  /** How many regions had been read by then. */
  readonly readRegions: number;
}

/** An event that was noted. Whether a title or an id can be reached, and what a title is called, is known only later. */
type NotedEvent = Changeable<AnchorEvent> | Changeable<HeadingEvent> | Exclude<StructureEvent, AnchorEvent | HeadingEvent>;

/** Collects what the reader finds. Lines the reader made up itself have no file and leave no trace. */
export class StructureRecorder {
  private readonly places = new FilePlaces();
  private readonly offsets = new FileOffsets();
  private partsOfPage = NO_PARTS;
  /** Where the header puts the table of contents. */
  contentsPlacement: DocumentPart['contentsPlacement'] = null;
  /** How often the render reads the lines that are read now. */
  copies = 1;
  private readonly events: NotedEvent[] = [];
  private readonly markup: Array<Changeable<MarkupText>> = [];
  private readonly skippedRegions: Array<Changeable<SkippedRegion>> = [];
  /** Regions in lines that were read once more. */
  private readonly forgotten: SkippedRegion[] = [];
  private readRegions: Array<Changeable<ReadRegion>> = [];
  private lineCount = 0;
  private cellCount = 0;
  private readonly unknownIncludes: UnknownIncludes;
  private readonly blocks: FencedBlock[] = [];
  /** The first fences of the blocks, each with the number of its block. */
  private readonly fences = new Map<SourceLine, number>();

  /**
   * Starts with nothing noted.
   *
   * @param document - The name of the document itself.
   * @param spent - What is used of the limits, which say whether places keep their values.
   * @param starts - Told where the included files start, if anybody wants to know.
   */
  constructor(private readonly document: string, private readonly spent: Spent, readonly starts?: FileStarts) {
    this.unknownIncludes = new UnknownIncludes(document);
    this.places.goOnIn(document, 0);
  }

  /**
   * Notes that a file is included.
   *
   * @param file - The name its lines carry.
   * @param lines - All of them.
   * @param repeat - How often it was included before.
   * @param include - The line of the directive.
   * @param attributes - What the parser sees there.
   */
  open(file: string, lines: readonly SourceLine[], repeat: number, include: SourceLine, attributes: DocumentAttributes): void {
    this.lineCount += lines.length;
    this.places.open(file, lines, repeat);
    this.offsets.open(file, repeat, attributes.levelOffset, include);
    this.starts?.open(file, repeat, attributes);
  }

  /**
   * Notes that a block starts, which can be the first one of its file.
   *
   * @param line - Its first line, or one above it.
   * @param offset - The level offset there.
   */
  reach(line: SourceLine, offset: number): void {
    this.offsets.reach(line, offset);
  }

  /** Notes that the page has a part before its first section. */
  notePreamble(): void {
    this.partsOfPage = { ...this.partsOfPage, hasPreamble: true };
  }

  /** Notes an AsciiDoc cell, each time it is read. */
  noteCell(): void {
    this.cellCount++;
  }

  /** Notes that a cell has a table of contents. */
  noteContentsInCell(): void {
    this.partsOfPage = { ...this.partsOfPage, hasContentsInCell: true };
  }

  /** Notes a macro that asks for the table of contents. */
  noteContentsMacro(): void {
    this.partsOfPage = { ...this.partsOfPage, hasContentsMacro: true };
  }

  /**
   * Notes what a line is, over what it was taken for before.
   *
   * @param line - Where; nothing is noted without one or for one the reader made up.
   * @param kind - What it is.
   */
  mark(line: SourceLine | undefined, kind: LineKind): void {
    if (line === undefined) return;
    this.places.mark(line, kind);
    this.starts?.read(line, kind);
  }

  /**
   * Notes the same for several lines.
   *
   * @param lines - Where.
   * @param kind - What they are.
   */
  markAll(lines: readonly SourceLine[], kind: LineKind): void {
    for (const line of lines) this.mark(line, kind);
  }

  /**
   * Notes a title, id, entry or include.
   *
   * @param event - What was found.
   */
  add(event: StructureEvent): void {
    this.events.push(event);
    if (event.type === 'include' && event.outcome === 'unavailable') this.unknownIncludes.add(event.place);
  }

  /**
   * Gets ready to take the uses of attributes in a text.
   *
   * @param inPdf - What the text sees in the PDF, where that is not what it sees on the page.
   * @returns What takes them.
   */
  usesToNote(inPdf: DocumentAttributes | null): NotedUses {
    return new NotedUses(keepsValues(this.spent), inPdf);
  }

  /**
   * Finds what some lines use, and changes nothing by that.
   *
   * @param lines - Where to look.
   * @param attributes - What they see.
   * @param substitutions - What is done to them.
   * @param inPdf - What they see in the PDF, where that is something else.
   * @returns What there is of it, and the lines that are shown.
   */
  usesIn(
    lines: readonly SourceLine[],
    attributes: DocumentAttributes,
    substitutions: readonly Substitution[] = ['attributes'],
    inPdf: DocumentAttributes | null = null,
  ): UsesOfText & Pick<TextToNote, 'lines'> {
    const noted = this.usesToNote(inPdf);
    const after = lines.some(({ text }) => text.includes('{')) ? attributes.copy() : attributes;
    const shown = after.carryOut(lines, substitutions, noted);
    return { ...noted.in(lines, after), lines: shown };
  }

  /**
   * Notes the attributes that a line uses which is no text.
   *
   * @param line - Where to look.
   * @param attributes - What it sees.
   * @param parts - Its parts in the order the render comes to them, where that is another one.
   */
  addUses(line: SourceLine, attributes: DocumentAttributes, parts: readonly SourceLine[] = [line]): void {
    const { uses } = this.usesIn(parts, attributes);
    const place = placeOf(line);
    if (uses !== undefined && place !== null) this.events.push({ type: 'use', place, end: place, uses, isRead: true });
  }

  /**
   * Notes the attributes a condition asks for by their names.
   *
   * @param line - The line of its directive.
   * @param names - The names as they are written, with a `,` or `+` between them.
   * @param start - Where they start in the line.
   */
  addCondition(line: SourceLine, names: string, start: number): void {
    const place = placeOf(line);
    if (place === null) return;
    const uses: AttributeUse[] = [];
    let from = start;
    for (const name of names.split(/[+,]/)) {
      const namePlace = placeOf(line, from, from + name.length);
      if (name !== '' && namePlace !== null) uses.push({ kind: 'condition', name, place, namePlace });
      from += name.length + 1;
    }
    this.events.push({ type: 'use', place, end: place, uses, isRead: true });
  }

  /**
   * Notes what lines use that give an attribute its value.
   *
   * @param lines - The lines, at least one.
   * @param attributes - What they see.
   * @param isRead - Whether the attribute takes the value.
   * @param steps - What is done to the value at once.
   * @returns What is noted where they have an image, whose folder is known only below them.
   */
  addValue(lines: readonly SourceLine[], attributes: DocumentAttributes, isRead: boolean, steps?: readonly Substitution[]): Changeable<UseEvent> | null {
    const hasImages = lines.some((line) => mayHoldImage(line));
    const { uses } = this.usesIn(lines, attributes, steps);
    const [first] = lines;
    const [last] = lines.slice(-1);
    const place = placeOf(first);
    if (place === null || (uses === undefined && !hasImages)) return null;
    const event: Changeable<UseEvent> = { type: 'use', place, end: placeOf(last) ?? place, uses: uses ?? [], isRead };
    this.events.push(event);
    return hasImages ? event : null;
  }

  /**
   * Notes how much longer the value of an entry has become than what is written.
   *
   * @param characters - By how many it has grown, less than none for one that is shorter.
   */
  noteGrowth(characters: number): void {
    this.spent.grownCharacters += Math.max(0, characters);
  }

  /**
   * Notes that a block or a place in the text has an id, or that an AsciiDoc cell has looked them all up.
   *
   * @returns How often such a cell looks up what the first one with that id is called: twice for the first id of all.
   */
  noteId(): number {
    this.spent.ids++;
    return this.spent.ids === 1 ? 2 : 1;
  }

  /**
   * Notes an id no title below can have.
   *
   * @param id - What is taken.
   * @param line - Where it stands.
   * @param reference - What a cross reference can name it by as well.
   */
  addTaken(id: string, line: SourceLine, reference: string | null = null): void {
    this.noteId();
    const place = placeOf(line);
    if (place !== null) this.events.push({ type: 'taken', id, reference, place });
  }

  /**
   * Changes how the title of the document is shown, which the whole header decides.
   *
   * @param shown - What the page has for it.
   */
  showDocumentTitle(shown: Pick<HeadingEvent, 'shownTitle' | 'namedTitle'>): void {
    const title = this.events.findLast((event) => event.type === 'heading' && event.role === 'document');
    if (title !== undefined) Object.assign(title, shown);
  }

  /** The id of the last title that was found, or null where it has none. */
  get lastHeadingId(): string | null {
    const heading = this.events.findLast((event) => event.type === 'heading');
    return heading?.id ?? heading?.madeId?.id ?? null;
  }

  /** Whether an include has come up whose text is not known. */
  get hasUnknown(): boolean {
    return this.unknownIncludes.hasAny;
  }

  /**
   * Notes that the rows of a table are not certain where an include among them is not known: it can make titles of the
   * first ones, or complete the last.
   *
   * @param rows - The lines between the fences.
   * @param end - The fence below them, if there is one.
   */
  addTable(rows: readonly SourceLine[], end: SourceLine | undefined): void {
    this.unknownIncludes.addTable(rows, end);
  }

  /**
   * Notes lines that an include could make something else of, whose text is not known.
   *
   * @param lines - Lines above or around it.
   */
  addDoubtful(lines: readonly SourceLine[]): void {
    this.unknownIncludes.addDoubtful(lines);
  }

  /**
   * Notes a delimited block, once, although the lines of a list item are gone through more than once.
   *
   * @param line - The fence that opens it.
   * @param fence - What that opens.
   * @param last - The fence that closes it, if one does.
   */
  addFenced(line: SourceLine, { context, terminator }: Pick<Fence, 'context' | 'terminator'>, last: SourceLine | undefined): void {
    const opening = placeOf(line);
    if (opening === null || this.fences.has(line)) return;
    this.fences.set(line, this.blocks.length);
    this.blocks.push({ terminator, opening, closing: last === undefined ? null : placeOf(last) });
    if (last === undefined) this.events.push({ type: 'unclosed', context, place: opening });
  }

  /**
   * Notes a text to look for inline markup in, unless its steps leave all markup alone or nothing of it is in a file.
   *
   * @param text - What to note, with its steps.
   * @returns What was noted of it, or null for nothing.
   */
  addMarkup(text: TextToNote): NotedText | null {
    return readsMarkup(text.substitutions) ? this.noteMarkup(textLines(text.lines), text) : null;
  }

  /**
   * Does the same with a pause after some thousand lines each.
   *
   * @param text - What to note, with its steps.
   * @param pace - Counts the lines.
   * @returns What {@link addMarkup} gives.
   */
  *addMarkupInSteps(text: TextToNote, pace: Pace): Generator<void, NotedText | null> {
    return readsMarkup(text.substitutions) ? this.noteMarkup(yield* textLinesInSteps(text.lines, pace), text) : null;
  }

  private noteMarkup(lines: readonly TextLine[], text: TextToNote): NotedText | null {
    const dropped = this.linesDropped(text.lines, text.written);
    // A text nothing is left of still says what it uses.
    const isDropped = lines.length === 0;
    if (dropped.length > 0) {
      this.markup.push({ ...notedText(text, dropped, false, isDropped), ...(isDropped && { isDropped }) });
    }
    if (isDropped) return null;
    const noted = notedText(text, lines, true);
    this.markup.push(noted);
    return noted;
  }

  private linesDropped(shown: readonly SourceLine[], written: readonly SourceLine[]): readonly TextLine[] {
    const kept = new Set(shown);
    return textLines([...new Set(written)].filter((line) => !kept.has(line)));
  }

  /**
   * Notes a condition that is not met.
   *
   * @param region - Where it starts and what it asks for.
   * @returns The same, whose end is noted once that is reached.
   */
  addSkippedRegion(region: SkippedRegion): Changeable<SkippedRegion> {
    const noted = { ...region };
    this.skippedRegions.push(noted);
    return noted;
  }

  /**
   * Notes a region whose lines are read.
   *
   * @param region - Where it starts and what would leave it out.
   * @returns The same, whose end is noted once that is reached.
   */
  addReadRegion(region: ReadRegion): Changeable<ReadRegion> {
    const noted = { ...region };
    this.readRegions.push(noted);
    return noted;
  }

  /**
   * Remembers how much is noted so far.
   *
   * @returns The point to go back to or to hide from.
   */
  checkpoint(): Checkpoint {
    return {
      events: this.events.length,
      opened: this.places.openedCount,
      offsets: this.offsets.changeCount,
      partsOfPage: this.partsOfPage,
      blocks: this.blocks.length,
      markup: this.markup.length,
      skippedRegions: this.skippedRegions.length,
      readRegions: this.readRegions.length,
    };
  }

  /**
   * Forgets what was found since a point, because the lines are read again.
   *
   * @param point - What {@link checkpoint} gave.
   * @param keepsUses - Whether to keep what they use: read again, they can be part of a comment, where nothing looks for it.
   */
  goBackTo(point: Checkpoint, keepsUses = false): void {
    const found = this.events.splice(point.events);
    if (keepsUses) this.events.push(...found.filter(({ type }) => type === 'use'));
    this.places.goBackTo(point.opened);
    this.offsets.goBackTo(point.offsets);
    this.partsOfPage = point.partsOfPage;
    this.markup.length = point.markup;
    this.forgotten.push(...this.skippedRegions.splice(point.skippedRegions));
    this.readRegions.length = point.readRegions;
    this.blocks.length = point.blocks;
    for (const [line, block] of this.fences) {
      if (block >= point.blocks) this.fences.delete(line);
    }
  }

  /**
   * Forgets what was found since a point, because it is a copy of what stands above that. Kept is only what stands for
   * the references in it and where its images are looked for: that can be something else than in the first one. A line
   * the first one drops is there if this one shows it.
   *
   * @param point - What {@link checkpoint} gave.
   * @param first - The same for the first one, which ends where this one starts.
   */
  forgetCopy(point: Checkpoint, first: Checkpoint): void {
    const texts = this.markup.slice(point.markup);
    const shown = texts.filter(({ isShown }) => isShown).flatMap(({ lines }) => lines.map(({ source }) => source));
    const used = usesOfCopy(this.events.slice(point.events), texts);
    this.goBackTo(point);
    this.events.push(...used);
    this.showDropped(first, shown);
  }

  /**
   * Notes that a copy shows lines of a text which the first one drops.
   *
   * @param first - What {@link checkpoint} gave above that one, of which nothing but the first one is noted since.
   * @param shown - All lines the copy shows.
   */
  showDropped(first: Checkpoint, shown: readonly SourceLine[]): void {
    const dropped = this.markup.slice(first.markup).filter(({ isShown }) => !isShown);
    if (dropped.length === 0) return;
    const spotOf = (line: SourceLine): string => `${line.file}\t${placeOf(line)?.from}`;
    const spots = new Set(shown.map((line) => spotOf(line)));
    for (const { substitutions, isNested, lines } of dropped) {
      const shownHere = lines.filter(({ source }) => spots.has(spotOf(source)));
      if (shownHere.length > 0) this.markup.push({ substitutions, isNested, lines: shownHere, isShown: true });
    }
  }

  /** Notes that the render shows nothing of the text found since a point. */
  hideMarkupSince(point: Checkpoint, isInDroppedRow?: true): void {
    this.partsOfPage = point.partsOfPage;
    for (const text of this.markup.slice(point.markup)) {
      text.isShown = false;
      delete text.isDropped;
      if (isInDroppedRow) text.isInDroppedRow = true;
    }
  }

  /** Notes that the render does not know the ids found since a point. */
  hideAnchorsSince(point: Checkpoint): void {
    for (const event of this.events.slice(point.events)) {
      if (event.type === 'anchor' || event.type === 'heading') event.isTarget = false;
    }
  }

  /**
   * Tells the parts below what they have to know of the includes and files above.
   *
   * @param open - The files whose lines may still come.
   * @returns What to go on from.
   */
  stateWith(open: readonly OpenPlace[]): RecordedState {
    return { waiting: this.offsets.waitingIn(open), ...this.unknownIncludes.state };
  }

  /**
   * Goes on below parts that another recorder has handed over.
   *
   * @param state - What that one has said at the end of the last of them.
   * @param open - The files whose lines may still come.
   */
  goOnFrom(state: RecordedState, open: readonly OpenPlace[]): void {
    this.offsets.waitFor(state.waiting);
    this.unknownIncludes.goOnFrom(state);
    for (const { name, repeat } of open) this.places.goOnIn(name, repeat);
  }

  /**
   * Hands over what was noted since the last time, and forgets it.
   *
   * @param open - The files whose lines may still come.
   * @param regions - The same of regions. Each of them belongs to the part it ends in.
   * @returns What was found in this part of the document.
   */
  takePart(open: readonly OpenPlace[], regions: readonly OpenRegion[] = []): DocumentPart {
    const isOpen = (file: string, repeat: number): boolean => open.some((one) => one.name === file && one.repeat === repeat);
    const part: DocumentPart = {
      ...this.partsOfPage,
      contentsPlacement: this.contentsPlacement,
      lineCount: this.lineCount,
      cellCount: this.cellCount,
      doubtfulLines: this.unknownIncludes.takeDoubtful(),
      events: this.events.splice(0),
      markup: this.markup.splice(0),
      blocks: this.blocks.splice(0),
      skippedRegions: this.skippedRegions.splice(0),
      forgotten: this.forgotten.splice(0),
      readRegions: this.takeReadRegions(regions),
      places: this.places.take((file, repeat) => (file === this.document && repeat === 0) || isOpen(file, repeat)),
      offsets: this.offsets.take(this.offsets.waitingIn(open)),
    };
    this.partsOfPage = NO_PARTS;
    this.contentsPlacement = null;
    this.lineCount = 0;
    this.cellCount = 0;
    this.fences.clear();
    return part;
  }

  /** Takes the regions that have ended, and keeps those that are still open. */
  private takeReadRegions(open: readonly OpenRegion[]): ReadRegion[] {
    const isOpen = (region: ReadRegion): boolean => open.some(({ noted }) => noted === region);
    const ended = this.readRegions.filter((region) => !isOpen(region));
    this.readRegions = this.readRegions.filter((region) => isOpen(region));
    return ended;
  }
}
