import type { FileInReadings, OtherStretch } from './file-in-readings';
import { areSamples, isOfTitle, isShown, kindIn, type PlacePart } from './file-places';
import { titleOf } from './line-grammar';
import type { LinesWanted } from './lines-wanted';
import type { Step } from './reading-way';
import type { SettingReading } from './setting-reading';
import { NOT_READ_AS_TEXT } from './shared-parts';
import type { SourceLine } from './source-line';
import type { LineKind } from './structure';

/** Tells a line with a cross reference. */
const HAS_REFERENCE = /<<|xref:/;

/** The lines that are judged by a reading, and the steps they are in. */
export interface Claim {
  /** Their numbers. */
  readonly lines: Set<number>;
  /** In the order they were found. */
  readonly steps: Set<Step>;
}

/** The numbers of the lines that can be more than plain text. */
interface Candidates {
  readonly titles: ReadonlySet<number>;
  readonly references: ReadonlySet<number>;
}

const isReadAsText = (kind: LineKind | undefined): boolean => isShown(kind) && !NOT_READ_AS_TEXT.has(kind);

/** Gives the lines of a file to the readings that show them. */
export class LineClaims {
  /** By reading, what was given to it. */
  readonly all = new Map<SettingReading, Claim>();
  /** Whether a line is looked for that is more than it is known to be: a title, or one with a cross reference. */
  isForMore = false;
  /** The readings that show the file as a sample alone, which count for a line only where nothing else shows it. */
  private readonly samples: OtherStretch[] = [];
  private isRepeated: boolean | null = null;
  private found: Candidates | null = null;

  /**
   * Starts without any.
   *
   * @param file - The file as its readings have it.
   * @param isWanted - Which lines somebody wants to know about; null for all of them.
   */
  constructor(private readonly file: FileInReadings, private readonly isWanted: LinesWanted | null) {}

  /**
   * Takes out of some lines those that nobody wants to know about.
   *
   * @param lines - The numbers of lines of the file.
   * @returns The rest.
   */
  wantedOf(lines: Set<number>): Set<number> {
    if (this.isWanted === null || lines.size === 0) return lines;
    const all = this.file.lines;
    for (const number of lines) {
      if (!this.isWanted(all.at(number - 1)?.text ?? '', all.at(number)?.text)) lines.delete(number);
    }
    return lines;
  }

  /**
   * Gives the lines that a reading shows to it. One that shows the file as a sample alone gets none yet.
   *
   * @param stretch - Some steps of the reading.
   * @param left - The lines nothing has shown so far. Those that are given are taken from them.
   * @param places - What the steps say about the file, where that is known.
   * @returns The lines that were given.
   */
  claim(stretch: OtherStretch, left: Set<number>, places = this.file.placesOf(stretch.steps)): readonly number[] {
    if (!this.isForMore && !this.file.isDocument && areSamples(places)) {
      this.samples.push({ reading: stretch.reading, steps: stretch.steps });
      return [];
    }
    return this.give(stretch, left, places);
  }

  /**
   * Gives the lines that nothing else shows to the readings that have the file as a sample.
   *
   * @param left - Those lines, from which the ones that are given are taken.
   */
  *claimSamples(left: Set<number>): Generator<void, void> {
    for (const stretch of this.samples) {
      yield* this.lookFurther(stretch.reading, this.give(stretch, left, this.file.placesOf(stretch.steps)));
    }
  }

  private give({ reading, steps }: OtherStretch, left: Set<number>, places: readonly PlacePart[]): readonly number[] {
    const shown = this.isForMore
      ? this.linesThatAreMore(left, steps)
      : [...left].filter((line) => this.isShownIn(places, steps, line));
    if (shown.length === 0) return shown;
    const claim = this.all.get(reading) ?? { lines: new Set(), steps: new Set() };
    this.all.set(reading, claim);
    for (const step of steps) claim.steps.add(step);
    for (const line of shown) {
      claim.lines.add(line);
      left.delete(line);
    }
    return shown;
  }

  private isShownIn(places: readonly PlacePart[], steps: readonly Step[], line: number): boolean {
    const kind = kindIn(places, line);
    if (kind !== undefined) return isShown(kind);
    // A blank line at the end of a piece has no kind, and neither has a line behind an excerpt that the piece ends with.
    if (this.file.isDocument) return steps.some(({ piece }) => piece.from < line && line <= piece.to);
    return places.some(({ from }) => from < line) && this.file.lines.at(line - 1)?.text.trim() === '';
  }

  /**
   * Adds the other places of the file in a reading where one line that is given to it can be more there: a title that a
   * block around the first place shows as text, or a cross reference that a listing shows as it is written.
   *
   * @param reading - The reading, which goes on to the end for it.
   * @param lines - The lines that were given to it.
   */
  *lookFurther(reading: SettingReading, lines: readonly number[]): Generator<void, void> {
    const claim = this.all.get(reading);
    if (claim === undefined || lines.length === 0 || !this.canComeAgain) return;
    if (this.linesToBeMore(lines, [...claim.steps]).length === 0) return;
    yield* reading.readTo(null);
    const steps = reading.steps.filter((step) => claim.steps.has(step) || this.file.placesOf([step]).length > 0);
    claim.steps.clear();
    for (const step of steps) claim.steps.add(step);
  }

  /** Whether a reading can include the file more than once. */
  private get canComeAgain(): boolean {
    const { file, isDocument, document, settings } = this.file;
    if (isDocument) return false;
    this.isRepeated ??=
      this.file.placesOf(document.steps).some(({ repeat }) => repeat > 0) || settings.track.canInclude(file);
    return this.isRepeated;
  }

  /**
   * Finds the lines that can be a title or have a cross reference, but are and have none in any of their readings.
   *
   * @param shown - The lines the document shows.
   * @returns Their numbers.
   */
  allToBeMore(shown: ReadonlySet<number>): Set<number> {
    const inDocument = this.linesToBeMore(shown, this.file.document.steps);
    const inOthers = [...this.all.values()].flatMap(({ lines, steps }) => this.linesToBeMore(lines, [...steps]));
    return this.wantedOf(new Set([...inDocument, ...inOthers]));
  }

  /**
   * Those of some lines that can be a title or have a cross reference, but are none and have none in any of some steps. A
   * line that a block of its own file shows as it is written is no more in any other place.
   */
  private linesToBeMore(lines: Iterable<number>, steps: readonly Step[]): readonly number[] {
    const { titles, references } = this.candidates;
    const places = this.file.placesOf(steps).map((place) => ({ place, isInBlock: this.startsInBlock(place) }));
    const isTextSomewhere = (line: number): boolean =>
      places.some(({ place, isInBlock }) => {
        const kind = kindIn([place], line);
        if (!isShown(kind) || kind === 'attributes') return false;
        return isInBlock || !NOT_READ_AS_TEXT.has(kind);
      });
    const candidates = [...lines].filter((line) => titles.has(line) || references.has(line));
    const wanted = new Set(candidates.filter((line) => isTextSomewhere(line)));
    for (const line of this.linesThatAreMore(wanted, steps)) wanted.delete(line);
    return [...wanted];
  }

  private get candidates(): Candidates {
    if (this.found !== null) return this.found;
    const all = this.file.lines;
    const numbersOf = (isOne: (line: SourceLine, index: number) => boolean): Set<number> =>
      new Set(all.filter((line, index) => isOne(line, index)).map(({ number }) => number));
    this.found = {
      titles: numbersOf(({ text }, index) => titleOf(text, all.at(index + 1)?.text) !== null),
      references: numbersOf(({ text }) => HAS_REFERENCE.test(text)),
    };
    return this.found;
  }

  /** Whether a block around the include shows the first line of the file as it is written. */
  private startsInBlock({ from, kinds }: PlacePart): boolean {
    const all = this.file.lines;
    const first = kinds.find((kind, index) => {
      const isCommentLine = all.at(from + index)?.text.startsWith('//') !== false;
      return isShown(kind) && kind !== 'blank' && !isCommentLine;
    });
    return NOT_READ_AS_TEXT.has(first);
  }

  /** Those of some lines that are a title in some steps, or no title but read for cross references. */
  private linesThatAreMore(left: ReadonlySet<number>, steps: readonly Step[]): readonly number[] {
    const { titles } = this.candidates;
    const found = new Set<number>();
    for (const { from, kinds } of this.file.placesOf(steps)) {
      for (const [index, kind] of kinds.entries()) {
        const line = from + index + 1;
        if (left.has(line) && (isOfTitle(kind) || (!titles.has(line) && isReadAsText(kind)))) found.add(line);
      }
    }
    if (found.size === left.size) return [...found];
    // The lines of a verse stand as they are written, and have cross references all the same.
    for (const line of this.linesOfMarkupIn(steps)) {
      if (left.has(line) && !titles.has(line)) found.add(line);
    }
    return [...found];
  }

  /** The numbers of the lines of the file whose macros the render reads. */
  private linesOfMarkupIn(steps: readonly Step[]): readonly number[] {
    const texts = steps
      .flatMap(({ piece }) => piece.found.markup)
      .filter((text) => text.isShown && text.substitutions.includes('macros'));
    const places = texts.flatMap(({ lines }) => lines.map(({ place }) => place));
    return places.filter(({ file }) => file === this.file.file).map(({ line }) => line);
  }
}
