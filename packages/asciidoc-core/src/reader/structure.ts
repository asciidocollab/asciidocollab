import { mayHoldImage, NotedUses, type AttributeUse, type ImageFolders, type UsesOfText } from './attribute-uses';
import type { ConditionAnswers } from './conditions';
import type { DocumentAttributes } from './document-attributes';
import type { DocumentPart, UnknownInclude } from './document-parts';
import { FileOffsets, type FileOffset, type OpenPlace } from './file-offsets';
import { FilePlaces } from './file-places';
import type { FileStarts } from './file-starts';
import type { Fence, FenceContext } from './line-grammar';
import { placeOf, type Place, type TextLine } from './place';
import type { OpenRegion } from './preprocessor';
import type { SourceLine } from './source-line';
import { keepsValues, type Spent } from './spent';
import { inParts, type Pace } from './steps';
import { readsMarkup, type Substitution } from './substitutions';

export { isSamePlace, placeIn, placeOf, rangesOf, type Place, type TextLine } from './place';

/** What a line of a file is to the reader. A line that is several things is the last of them it was read as. */
export type LineKind =
  | 'blank'
  | 'title'
  | 'underline'
  | 'author'
  | 'revision'
  | 'entry'
  | 'attributes'
  | 'block-title'
  | 'text'
  | 'verbatim'
  | 'passthrough'
  | 'fence'
  | 'table'
  | 'item'
  | 'term'
  /** A `+` that joins the next block to a list item. */
  | 'joint'
  | 'macro'
  | 'break'
  | 'comment'
  | 'directive'
  | 'include'
  /** Left out by a condition that is not met. */
  | 'skipped'
  /** Nested deeper than the reader goes. */
  | 'too-deep'
  /** In an included file, and not among the lines the include asks for, or front matter that is skipped. */
  | 'unread';

/** A title: that of the document, of a part, chapter or section, or one that belongs to no section. */
export interface HeadingEvent {
  /** Tells it from the other events. */
  readonly type: 'heading';
  /** `name` is the first section of a man page, which the render shows although it is no section to it. */
  readonly role: 'document' | 'section' | 'discrete' | 'name';
  /** The level the render gives it, with every level offset and the rules for parts of a book. */
  readonly level: number;
  /** The level its marker or underline says. */
  readonly writtenLevel: number;
  /** As it is written, without its marker and an anchor at its end. */
  readonly title: string;
  /** Where the text of the title stands. */
  readonly place: Place;
  /** Whether the line below makes it a title. */
  readonly isUnderlined: boolean;
  /** As a list of contents shows it, without its markup. */
  readonly shownTitle: string;
  /** As a cross reference can name it: with its markup, but its attribute references replaced. */
  readonly namedTitle: string;
  /** The id written for it, or null where the render makes one up. */
  readonly id: string | null;
  /** The text a cross reference can name it by in place of its title, or null where nothing gives it one. */
  readonly reference: string | null;
  /** The one the render makes up, or null where it does not. */
  readonly madeId: MadeId | null;
  /** How often the render reads it: each copy of a cell takes an id of its own. */
  readonly copies: number;
  /** False where no cross reference can lead to it, as it stands in the title row of a table. */
  readonly isTarget: boolean;
  /** In an AsciiDoc cell of a table, which is a document of its own. */
  readonly isNested: boolean;
}

/** An id made of a title. */
export interface MadeId {
  /** The id, before a number goes behind one that is taken. */
  readonly id: string;
  /** What stands between the two then. */
  readonly separator: string;
}

/**
 * An id that is taken from here on for the titles below, as that of an anchor in a text or of a title that is read once
 * more. Whether anything on the page has it is said elsewhere.
 */
export interface TakenEvent {
  /** Tells it from the other events. */
  readonly type: 'taken';
  /** The id. */
  readonly id: string;
  /** The text a cross reference can name it by as well, or null where it has none. */
  readonly reference: string | null;
  /** The line. */
  readonly place: Place;
}

/** An id given to a block by the lines above it, or to a title by the anchor at its end. */
export interface AnchorEvent {
  /** Tells it from the other events. */
  readonly type: 'anchor';
  /** What a cross reference names. */
  readonly id: string;
  /** The text a cross reference can name it by as well: the one given with the id, or the title of the block. */
  readonly reference: string | null;
  /** The id itself, or the whole line where an attribute reference made it. */
  readonly place: Place;
  /** False where no cross reference can lead to it, as the render makes the text it stands above part of a list item. */
  readonly isTarget: boolean;
  /** In an AsciiDoc cell of a table. */
  readonly isNested: boolean;
}

/** An attribute entry. */
export interface EntryEvent {
  /** Tells it from the other events. */
  readonly type: 'entry';
  /** The name as it is written, in small letters. Asciidoctor keeps `numbered` and `hardbreaks` under other names. */
  readonly name: string;
  /** Where the name stands, without a `!` before or behind it. */
  readonly namePlace: Place;
  /** The value on its line and those it is wrapped over, or null where the entry unsets the attribute. */
  readonly value: string | null;
  /** Its first line. */
  readonly place: Place;
  /** The place of the last line of the value. */
  readonly end: Place;
  /** In an AsciiDoc cell of a table. */
  readonly isNested: boolean;
  /** Set where it stands below the header of the document, and in no cell. */
  readonly isInBody?: true;
}

/** An include directive that counts. */
export interface IncludeEvent {
  /** Tells it from the other events. */
  readonly type: 'include';
  /** The target with its attribute references replaced. */
  readonly target: string;
  /** The name of the file that was read, or null where none was. */
  readonly file: string | null;
  /** How often that file was included before. */
  readonly repeat: number;
  /** The line of the directive. */
  readonly place: Place;
  /** `unavailable`: its lines are not known, so that nothing below it is certain. `text`: it stays in the text. */
  readonly outcome: 'read' | 'missing' | 'unavailable' | 'text';
  /** Whether the directive asks for some lines of the file only. */
  readonly isPartial: boolean;
  /** The line that was read right before it, be it in another file. Null where no line below could make a title of it. */
  readonly above: Place | null;
}

/** A delimited block that is never closed and takes everything below it. */
export interface UnclosedEvent {
  /** Tells it from the other events. */
  readonly type: 'unclosed';
  /** What its fence opens, which a style above it can turn into something else. */
  readonly context: FenceContext;
  /** The line that opens it. */
  readonly place: Place;
}

/** A delimited block. */
export interface FencedBlock {
  /** The line that closes it. */
  readonly terminator: string;
  /** Where its first fence stands. */
  readonly opening: Place;
  /** Where its last one stands, or null where nothing closes it. */
  readonly closing: Place | null;
}

/** What lines use that are no text: an entry, a directive, a macro, an attribute list, an author line. */
export interface UseEvent {
  /** Tells it from the other events. */
  readonly type: 'use';
  /** The first of the lines. */
  readonly place: Place;
  /** The last of them. */
  readonly end: Place;
  /** The attributes, in the order they are replaced. */
  readonly uses: readonly AttributeUse[];
  /** False where nobody reads the value the lines give an attribute, as the render has locked that or it is set already. */
  readonly isRead: boolean;
  /** Where the images in the value of an entry or in an author line are looked for, once `{name}` puts them into a text. */
  readonly folders?: ImageFolders;
}

/** A block macro that shows an image. */
export interface ImageEvent {
  /** Tells it from the other events. */
  readonly type: 'image';
  /** The line. */
  readonly place: Place;
  /** The target as it is written. */
  readonly target: string;
  /** Where that stands. */
  readonly targetPlace: Place;
  /** Where the image is looked for. */
  readonly folders: ImageFolders;
}

/** Something found in a document. */
export type StructureEvent = HeadingEvent | AnchorEvent | TakenEvent | EntryEvent | IncludeEvent | UnclosedEvent | UseEvent | ImageEvent;

/**
 * A text whose inline markup the render reads as one: a paragraph, a title, a term, a cell, or the text of a list item.
 * Markup can start on one of its lines and end on another.
 */
export interface MarkupText {
  /** Its lines without the blank ones. */
  readonly lines: readonly TextLine[];
  /** The steps the text goes through, in order. */
  readonly substitutions: readonly Substitution[];
  /** False where the render drops the block it stands in. Whether the title of a document is shown is up to the host. */
  readonly isShown: boolean;
  /** Set where the render only leaves it out because no line of it has values for all its attributes. */
  readonly isDropped?: true;
  /** Set in a row of a table that is dropped, which the PDF does not show either. */
  readonly isInDroppedRow?: true;
  /** In an AsciiDoc cell of a table. */
  readonly isNested: boolean;
  /** The attributes it uses, in the order they are replaced, those in its dropped lines among them. Missing without any. */
  readonly uses?: readonly AttributeUse[];
  /** Where its images are looked for, if it has any. */
  readonly folders?: ImageFolders;
  /** The same for the images in its passthroughs, where these set the folder themselves. */
  readonly foldersInPassed?: ImageFolders;
}

/** A condition that leaves out the lines below it. */
export interface SkippedRegion {
  /** The line of the directive. */
  readonly place: Place;
  /** What conditions have to find for the lines to be read. */
  readonly needs: ConditionAnswers;
  /**
   * The least changes of attributes that are enough for it, in the order the names are written: `ifdef::a,b[]` needs one
   * of two, and `ifdef::a+b[]` both.
   */
  readonly ways: readonly ConditionAnswers[];
  /**
   * The lines it leaves out, by file. One that an included file opens and does not close goes on behind the include.
   */
  readonly lines: ReadonlyMap<string, ReadonlySet<number>>;
  /** The line of the directive that ends it, or null where it goes on to the end or into another file. */
  readonly end: Place | null;
}

/** A condition that is met, whose lines are read. */
export interface ReadRegion {
  /** The line of the directive. */
  readonly place: Place;
  /** What conditions have to find for the lines to be left out. */
  readonly opposite: ConditionAnswers;
  /** The line of the directive that ends it, or null where it goes on to the end or into another file. */
  readonly end: Place | null;
}

/** What the lines of a document are, and what stands in them, in the order the render reads them. */
export interface DocumentStructure {
  /** For each file that was read, the kind of each of its lines, at the place of {@link firstTimes} where it is included again. */
  readonly lines: ReadonlyMap<string, readonly LineKind[]>;
  /**
   * For each file that is included more than once, how often it was included before the place that says what each of its
   * lines is: the first one where it is a title, as a block around another can show it as text, or else the first that reads it.
   */
  readonly firstTimes: ReadonlyMap<string, readonly number[]>;
  /**
   * By how much the levels of titles are shifted at the top of each included file, where it is included first. One that
   * is only shown as it is written has none.
   */
  readonly levelOffsets: ReadonlyMap<string, number>;
  /** How often each of these files was included before that, as a sample. */
  readonly firstRepeats: ReadonlyMap<string, number>;
  /** Whether the page has a part before its first section, which has an id of its own. */
  readonly hasPreamble: boolean;
  /** Whether the page has a table of contents with the id the render gives it. */
  readonly hasContents: boolean;
  /** Titles, ids, entries, includes and blocks that are never closed. */
  readonly events: readonly StructureEvent[];
  /** The delimited blocks. */
  readonly blocks: readonly FencedBlock[];
  /** Where to look for references and other inline markup. */
  readonly markup: readonly MarkupText[];
  /** By file, the numbers of lines that an include below them, whose text is not known, could make something else of. */
  readonly doubtfulLines: ReadonlyMap<string, ReadonlySet<number>>;
  /** What a reading with other attributes would show. */
  readonly skippedRegions: readonly SkippedRegion[];
  /** What a reading with other attributes would leave out, in no order. */
  readonly readRegions: readonly ReadRegion[];
  /** The attributes where the document ends, as a condition there would see them. */
  readonly attributes: ReadonlyMap<string, string>;
  /** The attributes where the document ends, as a paragraph below its last line would show them. */
  readonly shownAttributes: ReadonlyMap<string, string>;
  /** How many lines all files have that were read, each counted as often as it was included. */
  readonly lineCount: number;
  /** How many lines take as long to read, and as much memory: more than that where lines are very long or use very many attributes. */
  readonly work: number;
  /** Whether some of the document may be missing because it is larger than what is read of one. */
  readonly isLimited: boolean;
}

/**
 * Whether a place says what its line is: that of {@link DocumentStructure.firstTimes}, where a file is included more than once.
 *
 * @param structure - The reading the place is from.
 * @param place - Where something was found.
 */
export const isFirstTime = ({ firstTimes }: DocumentStructure, { file, line, repeat = 0 }: Place): boolean => (firstTimes.get(file)?.[line - 1] ?? 0) === repeat;

/** What the reader may still change of what it has noted. */
export type Changeable<Item> = { -readonly [Key in keyof Item]: Item[Key] };

/** A text that was noted and may go on. */
export type NotedText = Changeable<MarkupText>;

/** A text that is to be noted. */
export interface TextToNote extends Pick<MarkupText, 'substitutions' | 'isNested' | keyof UsesOfText> {
  /** The lines the render shows. */
  readonly lines: readonly SourceLine[];
  /** The same with those that are dropped for an attribute that is not set, whose markup counts once it is. */
  readonly written: readonly SourceLine[];
}

/** What is kept of a text. There are so many that taking apart and putting together what is known of each would take time. */
function notedText(text: TextToNote, lines: readonly TextLine[], isShown: boolean, hasUses = true): NotedText {
  const noted: NotedText = { substitutions: text.substitutions, isNested: text.isNested, lines, isShown };
  noteUses(noted, text);
  if (!hasUses) delete noted.uses;
  return noted;
}

/**
 * Notes what is used in a text whose lines are noted already.
 *
 * @param noted - The text.
 * @param found - What there is of it.
 */
export function noteUses(noted: NotedText, { uses, folders, foldersInPassed }: UsesOfText): void {
  if (uses !== undefined) noted.uses = uses;
  if (folders !== undefined) noted.folders = folders;
  if (foldersInPassed !== undefined) noted.foldersInPassed = foldersInPassed;
}

/** The lines of a text that have something in them and stand in a file. */
function textLines(lines: readonly SourceLine[]): readonly TextLine[] {
  return lines.flatMap((line) => {
    const place = line.text.trim() === '' ? null : placeOf(line);
    return place === null ? [] : [{ text: line.text, place, source: line }];
  });
}

function* textLinesInSteps(lines: readonly SourceLine[], pace: Pace): Generator<void, readonly TextLine[]> {
  const found: TextLine[] = [];
  yield* inParts(lines, pace, (part) => {
    for (const line of textLines(part)) found.push(line);
  });
  return found;
}

/** What parts of a document have to know of those above them. */
export interface RecordedState {
  /** The included files whose first block has not come yet. */
  readonly waiting: readonly FileOffset[];
  /** The last include in an included file whose text is not known. */
  readonly unknown: UnknownInclude | null;
  /** Whether there is any such include. */
  readonly hasUnknown: boolean;
}

/** Points in what is recorded, to go back to. */
export interface Checkpoint {
  /** How many there were. */
  readonly events: number;
  /** How many files had been opened. */
  readonly opened: number;
  /** How many changes the level offsets of files had had. */
  readonly offsets: number;
  /** Whether the page had one by then. */
  readonly hasPreamble: boolean;
  /** Whether one had been read. */
  readonly hasContentsMacro: boolean;
  /** Whether a cell had one of its own. */
  readonly hasContentsInCell: boolean;
  /** How many delimited blocks there were. */
  readonly blocks: number;
  /** How many texts there were. */
  readonly markup: number;
  /** How many there were by then. */
  readonly skippedRegions: number;
  /** How many regions had been read by then. */
  readonly readRegions: number;
}

/** Collects what the reader finds. Lines the reader made up itself have no file and leave no trace. */
export class StructureRecorder {
  private readonly places = new FilePlaces();
  private readonly offsets = new FileOffsets();
  private hasPreamble = false;
  private hasContentsMacro = false;
  private hasContentsInCell = false;
  /** Where the header puts the table of contents. */
  contentsPlacement: DocumentPart['contentsPlacement'] = null;
  /** How often the render reads the lines that are read now. */
  copies = 1;
  private readonly events: Array<Changeable<AnchorEvent> | Changeable<HeadingEvent> | Exclude<StructureEvent, AnchorEvent | HeadingEvent>> = [];
  private readonly markup: Array<Changeable<MarkupText>> = [];
  private readonly skippedRegions: Array<Changeable<SkippedRegion>> = [];
  /** Regions in lines that were read once more. */
  private readonly forgotten: SkippedRegion[] = [];
  private readRegions: Array<Changeable<ReadRegion>> = [];
  private readonly doubtfulLines = new Map<string, Set<number>>();
  private lineCount = 0;
  private cellCount = 0;
  /** Where the includes stand whose text is not known, as far as a table that is still to come can hold them. */
  private readonly unknown: Place[] = [];
  /** Those of them that stand in included files. */
  private unknownInFiles: UnknownInclude | null = null;
  private hadUnknown = false;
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
    this.hasPreamble = true;
  }

  /** Notes an AsciiDoc cell, each time it is read. */
  noteCell(): void {
    this.cellCount++;
  }

  /** Notes that a cell has a table of contents. */
  noteContentsInCell(): void {
    this.hasContentsInCell = true;
  }

  /** Notes a macro that asks for the table of contents. */
  noteContentsMacro(): void {
    this.hasContentsMacro = true;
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
    if (event.type !== 'include' || event.outcome !== 'unavailable') return;
    this.unknown.push(event.place);
    if (event.place.file !== this.document) this.unknownInFiles = { place: event.place, before: this.unknownInFiles, count: (this.unknownInFiles?.count ?? 0) + 1 };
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
  usesIn(lines: readonly SourceLine[], attributes: DocumentAttributes, substitutions: readonly Substitution[] = ['attributes'], inPdf: DocumentAttributes | null = null): UsesOfText & Pick<TextToNote, 'lines'> {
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
    return this.hadUnknown || this.unknown.length > 0;
  }

  /**
   * Notes that the rows of a table are not certain where an include among them is not known: it can make titles of the
   * first ones, or complete the last.
   *
   * @param rows - The lines between the fences.
   * @param end - The fence below them, if there is one.
   */
  addTable(rows: readonly SourceLine[], end: SourceLine | undefined): void {
    if (!this.hasUnknown) return;
    const first = new Map<string, number>();
    for (const { file, number } of rows) if (file !== null && !first.has(file)) first.set(file, number);
    const isAmongThem = ({ file, line }: Place): boolean => line > (first.get(file) ?? Infinity) && (end?.file !== file || line < end.number);
    if (!this.unknown.some((place) => isAmongThem(place))) return;
    this.addDoubtful(rows);
  }

  /**
   * Notes lines that an include could make something else of, whose text is not known.
   *
   * @param lines - Lines above or around it.
   */
  addDoubtful(lines: readonly SourceLine[]): void {
    for (const { file, number } of lines) {
      if (file === null) continue;
      const lines = this.doubtfulLines.get(file) ?? new Set();
      this.doubtfulLines.set(file, lines.add(number));
    }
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
    if (dropped.length > 0) this.markup.push({ ...notedText(text, dropped, false, isDropped), ...(isDropped && { isDropped }) });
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
    return { events: this.events.length, opened: this.places.openedCount, offsets: this.offsets.changeCount, hasPreamble: this.hasPreamble, hasContentsMacro: this.hasContentsMacro, hasContentsInCell: this.hasContentsInCell, blocks: this.blocks.length, markup: this.markup.length, skippedRegions: this.skippedRegions.length, readRegions: this.readRegions.length };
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
    this.hasPreamble = point.hasPreamble;
    this.hasContentsMacro = point.hasContentsMacro;
    this.hasContentsInCell = point.hasContentsInCell;
    this.markup.length = point.markup;
    this.forgotten.push(...this.skippedRegions.splice(point.skippedRegions));
    this.readRegions.length = point.readRegions;
    this.blocks.length = point.blocks;
    for (const [line, block] of this.fences) if (block >= point.blocks) this.fences.delete(line);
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
    const shown = this.markup.slice(point.markup).flatMap(({ isShown, lines }) => (isShown ? lines.map(({ source }) => source) : []));
    const used: StructureEvent[] = [];
    const addUses = ({ uses, folders }: UsesOfText, place: Place | null, end: Place | null, isRead: boolean): void => {
      const known = uses?.filter(({ kind, value }) => kind === 'reference' && value !== undefined) ?? [];
      if (place !== null && end !== null && (known.length > 0 || folders !== undefined)) used.push({ type: 'use', place, end, uses: known, isRead, folders });
    };
    for (const event of this.events.slice(point.events)) {
      if (event.type === 'image') used.push(event);
      if (event.type === 'use') addUses(event, event.place, event.end, event.isRead);
    }
    for (const text of this.markup.slice(point.markup)) {
      const [first] = text.lines;
      const [last] = text.lines.slice(-1);
      addUses(text, placeOf(first.source), placeOf(last.source), text.isShown || text.isDropped === true);
    }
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
    this.hasPreamble = point.hasPreamble;
    this.hasContentsMacro = point.hasContentsMacro;
    this.hasContentsInCell = point.hasContentsInCell;
    for (const text of this.markup.slice(point.markup)) {
      text.isShown = false;
      delete text.isDropped;
      if (isInDroppedRow) text.isInDroppedRow = true;
    }
  }

  /** Notes that the render does not know the ids found since a point. */
  hideAnchorsSince(point: Checkpoint): void {
    for (const event of this.events.slice(point.events)) if (event.type === 'anchor' || event.type === 'heading') event.isTarget = false;
  }

  /**
   * Tells the parts below what they have to know of the includes and files above.
   *
   * @param open - The files whose lines may still come.
   * @returns What to go on from.
   */
  stateWith(open: readonly OpenPlace[]): RecordedState {
    return { waiting: this.offsets.waitingIn(open), unknown: this.unknownInFiles, hasUnknown: this.hasUnknown };
  }

  /**
   * Goes on below parts that another recorder has handed over.
   *
   * @param state - What that one has said at the end of the last of them.
   * @param open - The files whose lines may still come.
   */
  goOnFrom({ waiting, unknown, hasUnknown }: RecordedState, open: readonly OpenPlace[]): void {
    this.offsets.waitFor(waiting);
    this.unknownInFiles = unknown;
    this.hadUnknown = hasUnknown;
    for (let include = unknown; include !== null; include = include.before) this.unknown.push(include.place);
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
    const { hasPreamble, hasContentsMacro, hasContentsInCell, contentsPlacement, lineCount, cellCount } = this;
    this.hasPreamble = false;
    this.hasContentsMacro = false;
    this.hasContentsInCell = false;
    this.contentsPlacement = null;
    this.lineCount = 0;
    this.cellCount = 0;
    this.fences.clear();
    const doubtfulLines = new Map(this.doubtfulLines);
    this.doubtfulLines.clear();
    const isOpen = (region: ReadRegion): boolean => regions.some(({ noted }) => noted === region);
    const readRegions = this.readRegions.filter((region) => !isOpen(region));
    this.readRegions = this.readRegions.filter((region) => isOpen(region));
    return {
      hasPreamble, hasContentsMacro, hasContentsInCell, contentsPlacement, lineCount, cellCount, doubtfulLines,
      events: this.events.splice(0), markup: this.markup.splice(0), blocks: this.blocks.splice(0),
      skippedRegions: this.skippedRegions.splice(0), forgotten: this.forgotten.splice(0), readRegions,
      places: this.places.take((file, repeat) => (file === this.document && repeat === 0) || open.some((one) => one.name === file && one.repeat === repeat)), offsets: this.offsets.take(this.offsets.waitingIn(open)),
    };
  }
}
