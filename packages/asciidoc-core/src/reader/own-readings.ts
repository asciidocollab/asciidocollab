import { joinDocument, type DocumentPart } from './document-parts';
import { isShown } from './file-places';
import { DocumentNames, type NamedHeading } from './heading-names';
import type { Claim } from './line-claims';
import { LineJudge } from './line-judge';
import type { LinesWanted } from './lines-wanted';
import type { ReadPieces } from './pieces';
import type { Reading, ReadOptions } from './read-options';
import type { Step } from './reading-way';
import type { KeepOfPart, SettingReading } from './setting-reading';
import { SettingReadings } from './setting-readings';
import { withoutShared } from './shared-parts';
import type { KnownSteps } from './step-sources';
import { isFirstTime } from './structure';

/** Some lines of a file, and the one reading that says what they are. */
export interface OwnReading {
  /**
   * One with the least answers that show them. That of the document has all of it. Another one has what stands in and
   * around these lines, and nothing the document has as well: a line without a kind is one it does not speak of.
   */
  readonly reading: Reading;
  /** Their numbers. One that is text here can be in another one as well, which includes the file in a place where it is a title or a link. */
  readonly lines: ReadonlySet<number>;
  /** The titles in these lines, with the ids they have in this reading. */
  readonly headings: readonly NamedHeading[];
}

/** The same with the reading it was taken from. */
export interface JudgedLines extends OwnReading {
  /** Null for that of the document. */
  readonly setting: SettingReading | null;
}

/** What is known of all lines of a file. */
export interface JudgedFile {
  /** That of the document first. */
  readonly readings: readonly JudgedLines[];
  /** The numbers of those no reading shows. */
  readonly leftOut: ReadonlySet<number>;
  /** As {@link OwnReadings} says it. */
  readonly isExact: boolean;
}

/** The readings of all lines of a file. */
export interface OwnReadings {
  /** That of the document first. A line that no condition can show is in none. */
  readonly readings: readonly OwnReading[];
  /**
   * Whether each line has the reading with the least answers. In a file with so many conditions that this would take too
   * long, the last ones are met together, and a line that needs a rare mix of them can be in none.
   */
  readonly isExact: boolean;
}

type AttributesAtEnd = Pick<Reading, 'attributes' | 'shownAttributes'>;

/** Some pieces of a reading as one reading, whose lines can still get a kind. */
type JoinedSteps = Pick<ReturnType<typeof joinDocument>, 'lines'> & Reading;

/**
 * Puts some pieces of a reading together.
 *
 * @param reading - One with other answers than the document.
 * @param steps - The pieces to take, in the order they were read.
 * @param judged - The document.
 * @returns The pieces as one reading.
 */
export function structureOfSteps(
  reading: SettingReading,
  steps: readonly Step[],
  { read, reading: document }: JudgedDocument,
): JoinedSteps {
  const parts = steps.map(({ piece }) => piece.found);
  const { attributes, shownAttributes } = document;
  const joined = joinDocument(read.text.file, null, parts, { attributes, shownAttributes, isLimited: false });
  let end: AttributesAtEnd | null = null;
  const attributesAt = (): AttributesAtEnd => (end ??= reading.attributesBehind(steps.at(-1)));
  return {
    ...joined,
    answers: reading.answers,
    get attributes() {
      return attributesAt().attributes;
    },
    get shownAttributes() {
      return attributesAt().shownAttributes;
    },
  };
}

/** The readings of one document in which the lines of its files are judged. */
export class JudgedDocument {
  /** The other readings than that of the document. */
  readonly settings: SettingReadings;
  /** The document as it was found, piece by piece. */
  readonly parts: readonly DocumentPart[];
  private found: DocumentNames | null = null;
  /** By the lines that were wanted, each file. */
  private readonly judged = new Map<LinesWanted | null, Map<string, JudgedFile>>([[null, new Map()]]);
  /** Of each reading the pieces that were put together last. Many small files can stand in the same ones. */
  private readonly joined = new Map<SettingReading, { readonly steps: readonly Step[]; readonly reading: JoinedSteps }>();

  /**
   * Starts with the document alone.
   *
   * @param read - The document in its pieces.
   * @param reading - The same put together.
   * @param options - What it is read with.
   * @param older - What was kept of an older text.
   * @param keep - Takes out of a part what nobody needs.
   */
  constructor(
    readonly read: ReadPieces,
    readonly reading: Reading,
    options: ReadOptions,
    older: ReadonlyMap<string, KnownSteps>,
    keep: KeepOfPart = withoutShared,
  ) {
    this.settings = new SettingReadings(read, options, older, keep);
    this.parts = read.pieces.map(({ found }) => found);
  }

  /** The ids of the document. */
  get names(): DocumentNames {
    return (this.found ??= new DocumentNames(this.parts));
  }

  /**
   * Whether the document shows every line of a file, and no condition could show one in another way.
   *
   * @param file - The name of the file.
   */
  showsAll(file: string): boolean {
    const isShownHere = this.reading.lines.get(file)?.every((kind) => isShown(kind)) === true;
    return isShownHere && !this.settings.track.canComeUpAgain(file);
  }

  /**
   * What stands in and around some files in the document.
   *
   * @param files - Their names.
   */
  partOf(files: ReadonlySet<string>): Pick<Reading, 'attributes' | 'events' | 'markup'> {
    if (files.size > 1) return this.reading;
    const parts = this.parts.filter(({ places }) => places.some(({ file }) => files.has(file)));
    return {
      attributes: this.reading.attributes,
      events: parts.flatMap(({ events }) => events),
      markup: parts.flatMap(({ markup }) => markup),
    };
  }

  /**
   * Finds for each line of a file the reading it is judged by. A line the document shows is judged by the document as its
   * settings make it. One that a condition leaves out is judged by the same settings and what that condition needs, and
   * so on for a condition within it. Nothing else is ever changed, and no other reading counts for the line.
   *
   * @param file - The name of the file.
   * @param isWanted - Which of the lines that the document does not show somebody wants to know about; null for all of them.
   * @returns The readings with their lines. The other lines may be missing.
   */
  *judgeInSteps(file: string, isWanted: LinesWanted | null = null): Generator<void, JudgedFile> {
    const judged = this.judged.get(isWanted) ?? new Map<string, JudgedFile>();
    this.judged.set(isWanted, judged);
    const known = this.judged.get(null)?.get(file) ?? judged.get(file);
    if (known !== undefined) return known;
    yield;
    const { shown, left } = this.linesOf(file);
    const { claims, isExact } = yield* new LineJudge(file, this.settings, this.reading, isWanted).judge(shown, left);
    const readings: JudgedLines[] = shown.size === 0 ? [] : [this.shownIn(file, shown)];
    for (const [setting, claim] of claims) {
      readings.push(this.claimedIn(file, setting, claim));
      yield;
    }
    const found = { readings, leftOut: left, isExact };
    judged.set(file, found);
    return found;
  }

  /** The numbers of the lines of a file that the document shows, and of those it leaves out. */
  private linesOf(file: string): { readonly shown: ReadonlySet<number>; readonly left: Set<number> } {
    const shown = new Set<number>();
    const left = new Set<number>();
    // In the document itself nothing but its front matter is not read. An excerpt leaves lines out that another include can have.
    const isDocument = file === this.read.text.file;
    for (const [index, kind] of (this.reading.lines.get(file) ?? []).entries()) {
      const isShownHere = isShown(kind) || (isDocument && kind === 'unread');
      (isShownHere ? shown : left).add(index + 1);
    }
    return { shown, left };
  }

  /** The lines of a file that are judged by another reading. */
  private claimedIn(file: string, setting: SettingReading, claim: Claim): JudgedLines {
    const reading = this.readingAround(setting, claim, file);
    const own = this.names.headingsIn(setting, this.parts).ownIn(file);
    return { setting, reading, lines: claim.lines, headings: headingsAt(own, reading, file, claim.lines) };
  }

  /** Puts together what stands in and around some lines of a file, once for all files that stand in the same pieces. */
  private readingAround(setting: SettingReading, { lines, steps: around }: Claim, file: string): Reading {
    const steps = [...around];
    const known = this.joined.get(setting);
    const isSame = known?.steps.length === steps.length && known.steps.every((step, index) => step === steps[index]);
    const reading = isSame ? known.reading : structureOfSteps(setting, steps, this);
    this.joined.set(setting, { steps, reading });
    const kinds = reading.lines.get(file) ?? [];
    reading.lines.set(file, kinds);
    for (const line of lines) kinds[line - 1] ??= 'blank';
    return reading;
  }

  /** The reading of the lines the document shows. Only some want to know its titles, for which all in the document get their ids. */
  private shownIn(file: string, lines: ReadonlySet<number>): JudgedLines {
    const { reading } = this;
    let headings: readonly NamedHeading[] | null = null;
    const findHeadings = (): readonly NamedHeading[] => {
      headings ??= headingsAt(this.names.headingsOf(file), reading, file, lines);
      return headings;
    };
    return {
      setting: null,
      reading,
      lines,
      get headings() {
        return findHeadings();
      },
    };
  }
}

/** The titles in some lines of a file, for a file that is included more than once those of the first time. */
const headingsAt = (
  headings: readonly NamedHeading[],
  reading: Reading,
  file: string,
  lines: ReadonlySet<number>,
): NamedHeading[] =>
  headings.filter(({ heading: { place } }) => place.file === file && lines.has(place.line) && isFirstTime(reading, place));
