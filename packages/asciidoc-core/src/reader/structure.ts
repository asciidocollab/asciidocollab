import type { AttributeUse, ImageFolders } from './attribute-uses';
import type { ConditionAnswers } from './conditions';
import type { FenceContext } from './line-grammar';
import type { Place, TextLine } from './place';
import type { Substitution } from './substitutions';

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
export const isFirstTime = ({ firstTimes }: DocumentStructure, { file, line, repeat = 0 }: Place): boolean =>
  (firstTimes.get(file)?.[line - 1] ?? 0) === repeat;

/** What the reader may still change of what it has noted. */
export type Changeable<Item> = { -readonly [Key in keyof Item]: Item[Key] };
