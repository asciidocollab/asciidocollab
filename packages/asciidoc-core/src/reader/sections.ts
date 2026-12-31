import { NO_ANSWERS } from './conditions';
import type { DocumentPart } from './document-parts';
import { DocumentText } from './document-text';
import { JudgedDocument, type OwnReading } from './own-readings';
import { withoutShared } from './shared-parts';
import { readPiecesInSteps, structureOf, type ReadPieces } from './pieces';
import type { ReadOptions } from './read-options';
import { skipsFrontMatter } from './reading-run';
import type { KnownSteps } from './step-sources';
import { heldBy } from './size-in-memory';
import { inOneGo } from './steps';

/** A section of a document. */
export interface FileSection {
  /** The line of its title. */
  readonly line: number;
  /** 0 for the title of the document, 1 for that of a chapter; a level offset can make it more than 5. */
  readonly level: number;
  /** As it is written, without its marker. */
  readonly title: string;
  /** The same with its attribute references replaced. */
  readonly shownTitle: string;
  /** What a cross reference names, with the number behind one that is taken above; empty where the render gives none. */
  readonly id: string;
  /** Whether the document shows it. Otherwise a condition leaves it out. */
  readonly isShown: boolean;
}

/** Leaves of a part only what says where the sections of the document are. */
const forSections = (file: string) => (part: DocumentPart): DocumentPart => {
  const isOwn = ({ lines }: DocumentPart['skippedRegions'][number]): boolean => lines.has(file);
  return {
      ...part,
      events: part.events.filter(({ type }) => type === 'heading' || type === 'anchor' || type === 'taken'),
      markup: [],
      blocks: [],
      offsets: [],
      readRegions: part.readRegions.filter(({ end }) => end === null),
      doubtfulLines: new Map(),
      skippedRegions: part.skippedRegions.filter((region) => isOwn(region)),
      forgotten: part.forgotten.filter((region) => isOwn(region)),
      places: part.places.filter((place) => place.file === file),
    };
};

/** The sections among the lines that are judged by one reading. */
function sectionsIn({ headings, reading }: OwnReading): FileSection[] {
  const seen = new Set<number>();
  return headings.flatMap(({ heading, names }) => {
    if (heading.isNested || heading.role === 'discrete') return [];
    const { place: { line }, level, title, shownTitle } = heading;
    // A document that includes itself has each of its lines several times.
    if (seen.has(line)) return [];
    seen.add(line);
    return [{ line, level, title: title.trim(), shownTitle: shownTitle.trim(), id: names.at(0) ?? '', isShown: reading.answers.size === 0 }];
  });
}

/** The sections of one document, and what is kept to find them again after a change without reading all of it. */
export class KeptSections {
  /** How many lines the last call has read. */
  linesRead = 0;
  /** Whether the last call has read each line as its own conditions have it, as {@link OwnReadings} says it. */
  isExact = true;
  private text: DocumentText | null = null;
  private document: ReadPieces | null = null;
  private settings: ReadonlyMap<string, KnownSteps> = new Map();

  /** About how many bytes all that is kept takes. The texts of included files, which the caller has as well, are not in it. */
  get size(): number {
    return heldBy([...(this.document === null ? [] : [this.document]), ...this.settings.values()]);
  }

  /**
   * Finds the sections, each line judged by its own reading: that of the document, or for a line it leaves out, that
   * with what its conditions need.
   *
   * @param content - The text of the document.
   * @param options - What it is read with, the same each time but for its texts.
   * @returns The sections from the first line to the last.
   */
  read(content: string, options: ReadOptions): FileSection[] {
    return inOneGo(this.readInSteps(content, options));
  }

  /**
   * Finds the sections some thousand lines at a time. What was kept before stays until the end.
   *
   * @param content - The text of the document.
   * @param options - What it is read with. It has to find the same files all through.
   * @returns The sections from the first line to the last.
   */
  *readInSteps(content: string, options: ReadOptions): Generator<void, FileSection[]> {
    const { file } = options;
    const text = this.text?.next(file, content, skipsFrontMatter(options)) ?? new DocumentText(file, content, skipsFrontMatter(options));
    const document = yield* readPiecesInSteps(
      text,
      { ...options, answers: NO_ANSWERS, answersAreAttributes: true },
      this.document,
      { keep: forSections(file) },
    );
    const judged = new JudgedDocument(
      document,
      { ...structureOf(document), answers: NO_ANSWERS },
      options,
      this.settings,
      (part, beside) => withoutShared(forSections(file)(part), beside),
    );
    const { readings, isExact } = yield* judged.judgeInSteps(file);
    text.files.clear();
    this.text = text;
    // No other reading can go on from one that has reached a limit.
    this.document = document.isLimited ? null : document;
    this.settings = judged.settings.known;
    this.linesRead = document.linesRead + judged.settings.cost.linesRead;
    this.isExact = isExact;
    return readings.flatMap((own) => sectionsIn(own)).toSorted((one, other) => one.line - other.line);
  }
}
