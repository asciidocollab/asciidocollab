import type { PlacePart } from './file-places';
import { isAtOrBehind, isSameMark, placeKeyOf, type Mark } from './mark';
import { OtherIncludes, type IncludingDocument } from './other-includes';
import type { Piece } from './piece-run';
import type { ReadPieces } from './pieces';
import { asLeftOut, PlacedRegions } from './placed-regions';
import type { ReadOptions } from './read-options';
import type { SharedDocument, SharedPieces, Step } from './reading-way';
import { firstThat, listsByKey, numbersByName, type NumbersByName } from './sorted';
import type { SourceLine } from './source-line';
import { addSpent, differenceOf, nothingSpent, type Spent } from './spent';
import type { SkippedRegion } from './structure';

/** The document as its own settings make it, from whose pieces all other readings start. */
export class DocumentTrack implements SharedDocument, IncludingDocument {
  private places: ReadonlyMap<string, number> | null = null;
  private asking: NumbersByName | null = null;
  private others: OtherIncludes | null = null;
  private regions: readonly SkippedRegion[] | null = null;
  private allRegions: readonly SkippedRegion[] | null = null;
  private placed: PlacedRegions | null = null;
  private allSteps: readonly Step[] | null = null;
  private filePlaces: ReadonlyMap<string, readonly PlacePart[]> | null = null;
  private readonly above: Spent[] = [nothingSpent()];

  /**
   * Starts to look things up.
   *
   * @param read - The document in its pieces.
   * @param options - What it is read with.
   */
  constructor(readonly read: ReadPieces, readonly options: ReadOptions) {
    for (const { spent } of read.pieces) {
      const sum = { ...nothingSpent(), ...this.above.at(-1) };
      addSpent(sum, spent);
      this.above.push(sum);
    }
  }

  /** @inheritdoc */
  get pieces(): readonly Piece[] {
    return this.read.pieces;
  }

  /** How many pieces there are. */
  get length(): number {
    return this.read.pieces.length;
  }

  /** The pieces with the places behind them. */
  get steps(): readonly Step[] {
    const { pieces } = this.read;
    return (this.allSteps ??= pieces.map((piece, index) => ({
      piece,
      end: pieces.at(index + 1)?.start ?? null,
      beside: [],
    })));
  }

  /**
   * Finds what the document says about the lines of a file.
   *
   * @param file - The document or one that it includes.
   * @returns Nothing for a file it does not have.
   */
  placesOf(file: string): readonly PlacePart[] {
    this.filePlaces ??= listsByKey(
      this.read.pieces.flatMap(({ found }) => found.places.map((place) => [place.file, place] as const)),
    );
    return this.filePlaces.get(file) ?? [];
  }

  /** The conditions the document does not meet, with the steps they are in. */
  get regionsLeftOut(): PlacedRegions {
    return (this.placed ??= new PlacedRegions(this.steps));
  }

  /**
   * The lines of a file as the include has found it that brings it in.
   *
   * @param file - The document or one that a reading includes.
   * @returns None where nothing includes it.
   */
  linesOf(file: string): readonly SourceLine[] {
    const { text } = this.read;
    return file === text.file ? text.all : text.files.of(this.options.known?.texts.get(file) ?? '', file);
  }

  /** The conditions the document does not meet. */
  get leftOut(): readonly SkippedRegion[] {
    return (this.regions ??= this.regionsLeftOut.all.map(({ region }) => region));
  }

  /** All conditions of the document. One that is met brings a file only by what it sets for others. */
  get conditions(): readonly SkippedRegion[] {
    if (this.allRegions !== null) return this.allRegions;
    const met = this.read.pieces.flatMap(({ found }) => found.readRegions);
    this.allRegions = [...this.leftOut, ...met.map((region) => asLeftOut(region))];
    return this.allRegions;
  }

  /** What its includes can bring into another reading. */
  private get otherIncludes(): OtherIncludes {
    return (this.others ??= new OtherIncludes(this));
  }

  /** Whether an include can name another file than in the document. */
  get hasOtherTargets(): boolean {
    return this.otherIncludes.hasOtherTargets;
  }

  /**
   * Tells whether a condition can bring a file that the document does not include there.
   *
   * @param file - One that the document or another reading has.
   * @param region - The condition, or none to ask for any of the document.
   * @returns True as well where it can only do so together with another one.
   */
  canInclude(file: string, region: SkippedRegion | null = null): boolean {
    return this.otherIncludes.canInclude(file, region);
  }

  /**
   * Whether some condition can include a file in one more place, where its lines may be something else.
   *
   * @param file - One that the document includes, or itself, which is there once.
   */
  canComeUpAgain(file: string): boolean {
    return file !== this.read.text.file && this.conditions.length > 0 && this.canInclude(file);
  }

  /** The pieces that have a line between two places. */
  between(start: Mark | null, end: Mark | null): readonly Piece[] {
    const { pieces } = this.read;
    const from = start === null ? 0 : this.numberBehind(start);
    const first = start === null ? null : pieces.at(from)?.start;
    const isThere = start === null || (first && placeKeyOf(first) === placeKeyOf(start));
    return pieces.slice(isThere ? from : Math.max(0, from - 1), this.numberBehind(end));
  }

  /** What some pieces have used of the limits. */
  spentIn({ from, to }: SharedPieces): Spent {
    return differenceOf(this.above[to], this.above[from]);
  }

  /**
   * Finds the piece that starts where a reading is and in the same way.
   *
   * @param key - Where the reading is, as {@link placeKeyOf} names it.
   * @param mark - Gives all that decides how it goes on.
   * @returns Its number, or undefined.
   */
  numberAt(key: string, mark: () => Mark): number | undefined {
    this.places ??= new Map(
      this.read.pieces.flatMap(({ start }, index) => (start === null ? [] : [[placeKeyOf(start), index] as const])),
    );
    const index = this.places.get(key);
    const start = index === undefined ? null : this.read.pieces[index].start;
    return start !== null && isSameMark(start, mark()) ? index : undefined;
  }

  /**
   * Finds the next piece that depends on one of some names.
   *
   * @param names - Attributes and comparisons.
   * @param from - The number of the piece to start with.
   * @returns Its number, or that behind the last piece.
   */
  nextAsking(names: readonly string[], from: number): number {
    this.asking ??= numbersByName(this.read.pieces.map(({ looked }) => looked));
    let next = this.length;
    for (const name of names) {
      const numbers = this.asking.get(name) ?? [];
      next = Math.min(next, numbers.at(firstThat(numbers, (number) => number >= from)) ?? next);
    }
    return next;
  }

  /**
   * Finds the first piece that starts at a place or behind it.
   *
   * @param place - A place, or null for the end of the document.
   * @returns Its number, or that behind the last piece.
   */
  numberBehind(place: Mark | null): number {
    if (place === null) return this.length;
    return firstThat(this.read.pieces, ({ start }) => start !== null && isAtOrBehind(start, place));
  }
}
