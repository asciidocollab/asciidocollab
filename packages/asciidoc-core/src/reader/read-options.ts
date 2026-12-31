import type { ConditionAnswers } from './conditions';
import type { TextStart } from './document-attributes';
import type { DocumentPart } from './document-parts';
import type { IncludeResolver } from './preprocessor';
import type { FileLines } from './source-line';
import type { DocumentStructure } from './structure';

/** One reading of a document. */
export interface Reading extends DocumentStructure {
  /** What its conditions were told, in place of what the document says. */
  readonly answers: ConditionAnswers;
}

/** Reads a document with some answers given; between two steps something else may run. */
export type ReadInSteps = (answers: ConditionAnswers) => Generator<void, Reading>;

/** The readings of a text that were made already, for all who ask for some of them. */
export interface KnownReadings {
  /** The text of every file that was read, by its name. */
  readonly texts: ReadonlyMap<string, string>;
  /**
   * Whether they are of a text, and not of a part of it that is read by itself.
   *
   * @param content - The text.
   * @param options - What it is to be read with.
   * @returns False for another text, another file and one that starts in another way.
   */
  isOf(content: string, options: ReadOptions): boolean;
  /**
   * The one with some answers, which is made if there is none yet.
   *
   * @param answers - What conditions are told.
   * @param areAttributes - Whether all else finds the answers too.
   * @returns The reading.
   */
  read(answers: ConditionAnswers, areAttributes: boolean): Reading;
}

/** What a document is read with. */
export interface ReadOptions {
  /** The name of the file, which the places in the result carry. */
  readonly file: string;
  /** The attributes the render sets before the document, with `embedded` among them where it puts no page around it. */
  readonly attributes?: ReadonlyMap<string, string>;
  /** Those of them no entry of the document changes. */
  readonly locked?: ReadonlySet<string>;
  /** Those that are not there although every document starts with them, as a file that includes this one has unset them. */
  readonly unset?: ReadonlySet<string>;
  /** Finds included files. Without it every include is `unavailable`. */
  readonly resolveInclude?: IncludeResolver;
  /**
   * `chapter` for a file that others include and that is read alone: it has no header, so that its first title is a
   * section, and stands below the header of the document around it.
   */
  readonly start?: 'document' | 'chapter';
  /** What conditions find in place of what the document says, as a `SkippedRegion` needs it. */
  readonly answers?: ConditionAnswers;
  /**
   * Whether all else finds the answers too, as in a render that has set or unset these attributes for good. Otherwise
   * only the conditions that ask for a name find them, and `{name}` is what the document says.
   */
  readonly answersAreAttributes?: boolean;
  /**
   * What the text of a file starts with that others include and that is read alone. The `attributes` are then all that
   * conditions find at its top, without those every document starts with.
   */
  readonly startInText?: TextStart;
  /**
   * Given where nobody asks for what stands in the included files: they are then read only for what they do to the lines
   * below them, without most of their plain text. It keeps the lines of these files for all documents that are read so.
   */
  readonly onlyEffects?: FileLines;
  /**
   * Takes out of each part of the document what nobody will ask for, so that it is not kept.
   *
   * @param part - What was found in it.
   * @returns What is to be kept.
   */
  readonly keep?: (part: DocumentPart) => DocumentPart;
  /** How many lines of included files and uses of attributes there may be. Files that come behind that are left out; the render has no such limit. */
  readonly mostTaken?: number;
  /** Readings of the same text with the same options. */
  readonly known?: KnownReadings;
}
