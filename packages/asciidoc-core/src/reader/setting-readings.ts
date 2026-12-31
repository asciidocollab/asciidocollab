import type { ConditionAnswers } from './conditions';
import { namesIn, setsAny } from './deciding-lines';
import { skippedRegionsIn, type DocumentPart } from './document-parts';
import { DocumentTrack } from './document-track';
import { isShown, kindIn, type PlacePart } from './file-places';
import type { Piece } from './piece-run';
import type { ReadPieces } from './pieces';
import type { ReadOptions } from './read-options';
import { keyOf, MAX_READINGS_TOGETHER, needsTogether } from './read-structure';
import { SettingReading, type KeepOfPart, type ReadingCost } from './setting-reading';
import { linesLeftOut } from './placed-regions';
import { listsByKey } from './sorted';
import type { KnownSteps } from './step-sources';
import { Pace } from './steps';
import type { SkippedRegion } from './structure';

/** Whether some places of a file show a line of it. */
const isShownIn = (places: readonly PlacePart[], line: number): boolean => isShown(kindIn(places, line));

/** A reading that has come to the end. */
interface WholeReading {
  readonly reading: SettingReading;
  /**
   * Finds what it says of a file that the document does not.
   *
   * @param file - The name of the file.
   */
  readonly placesOf: (file: string) => readonly PlacePart[];
}

/** Finds what some parts of a reading say of a file, which can be nothing. */
function placesIn(parts: readonly DocumentPart[]): WholeReading['placesOf'] {
  const byFile = listsByKey(parts.flatMap((part) => part.places).map((place) => [place.file, place] as const));
  return (file) => byFile.get(file) ?? [];
}

/** Whether a region leaves out one of some lines of a file. */
const leavesOutAny = (region: SkippedRegion, file: string, lines: ReadonlySet<number>): boolean =>
  linesLeftOut(region, file).some((line) => lines.has(line));

/** The attributes that a condition asks for or compares something with. */
const namesAskedBy = ({ ways }: SkippedRegion): string[] =>
  ways.flatMap((way) => [...way.keys()].flatMap((asked) => namesIn(asked)));

/** The texts of the files that were included where some pieces were read. */
const contentsAskedBy = (pieces: Iterable<Piece>): string[] =>
  [...pieces].flatMap(({ asked }) =>
    asked.flatMap(({ answer }) => (typeof answer === 'object' ? [answer.content] : [])),
  );

/** The readings of one document with other answers than its own. */
export class SettingReadings {
  /** The document as its settings make it. */
  readonly track: DocumentTrack;
  /** What they have taken so far. */
  readonly cost: ReadingCost = { linesRead: 0, work: 0, bytes: 0, pace: new Pace() };
  private readonly readings = new Map<string, SettingReading>();
  private met: readonly WholeReading[] | null = null;

  /**
   * Starts without any.
   *
   * @param document - The document as its settings make it.
   * @param options - What it is read with.
   * @param older - By key, what the readings of an older text have left.
   * @param keep - Takes out of a part of the document what nobody needs.
   */
  constructor(
    document: ReadPieces,
    private readonly options: ReadOptions,
    private readonly older: ReadonlyMap<string, KnownSteps>,
    private readonly keep: KeepOfPart,
  ) {
    this.track = new DocumentTrack(document, options);
  }

  /**
   * Finds a reading, and starts it if there is none.
   *
   * @param answers - What its conditions are told.
   * @param parent - One with fewer answers that has led to this one, or null for the document.
   * @returns The reading, as far as it has come.
   */
  with(answers: ConditionAnswers, parent: SettingReading | null): SettingReading {
    const key = keyOf(answers);
    const known = this.readings.get(key);
    if (known !== undefined) return known;
    const options = { ...this.options, answers, answersAreAttributes: true };
    const older = this.older.get(key);
    const reading = new SettingReading(this.track, options, parent, older, this.keep, this.cost);
    this.readings.set(key, reading);
    return reading;
  }

  /**
   * Tells whether what one condition leaves out can decide about others: where one ends in another file or nowhere, or
   * where a text sets what a condition around some lines asks for.
   *
   * @param file - A file.
   * @param lines - The numbers of those of its lines that are looked for.
   * @returns False where each condition can be met by itself.
   */
  *canDependOnMixes(file: string, lines: ReadonlySet<number>): Generator<void, boolean> {
    const readings = [this.track, ...this.readings.values()];
    const pieces = new Set(readings.flatMap(({ steps }) => steps.map(({ piece }) => piece)));
    const names = new Set<string>();
    for (const { found } of pieces) {
      const skipped = skippedRegionsIn([found]);
      if ([...skipped, ...found.readRegions].some(({ end }) => end === null)) return true;
      const around = skipped.filter((region) => leavesOutAny(region, file, lines));
      for (const name of around.flatMap((region) => namesAskedBy(region))) names.add(name);
    }
    if (names.size === 0) return false;
    for (const content of new Set([this.track.read.text.content, ...contentsAskedBy(pieces)])) {
      yield;
      if (setsAny(content, names)) return true;
    }
    return false;
  }

  /**
   * Finds readings of the whole document that show most of what it leaves out: each meets as many conditions as go
   * together, a few times, as those can have others in them.
   *
   * @returns The same ones each time.
   */
  *together(): Generator<void, readonly WholeReading[]> {
    if (this.met !== null) return this.met;
    const found: WholeReading[] = [];
    let waiting = this.track.regionsLeftOut.all.map(({ region }) => region);
    for (let count = 0; count < MAX_READINGS_TOGETHER; count++) {
      const needs = needsTogether(waiting.map((region) => region.needs));
      if (needs.size === 0) break;
      const last = found.at(-1)?.reading ?? null;
      const answersSoFar = last?.answers ?? this.track.read.answers;
      const reading = this.with(new Map([...answersSoFar, ...needs]), last);
      yield* reading.readTo(null);
      const parts = reading.steps.map(({ piece }) => piece.found);
      found.push({ reading, placesOf: placesIn(parts) });
      waiting = [...waiting, ...skippedRegionsIn(parts)].filter((region) => !this.isRead(region, found));
    }
    this.met = found;
    return found;
  }

  /** Whether the document or one of some readings shows the first line of a region in one of its files. */
  private isRead({ lines }: SkippedRegion, readings: readonly WholeReading[]): boolean {
    return [...lines].some(([file, [first]]) => {
      const inDocument = this.track.placesOf(file);
      return isShownIn(inDocument, first) || readings.some(({ placesOf }) => isShownIn(placesOf(file), first));
    });
  }

  /** What the readings of the next text can go on from. */
  get known(): ReadonlyMap<string, KnownSteps> {
    return new Map([...this.readings].map(([key, reading]) => [key, reading.known]));
  }
}
