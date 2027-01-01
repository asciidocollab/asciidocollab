import { skippedRegionsIn } from './document-parts';
import type { Step } from './reading-way';
import { listsByKey } from './sorted';
import type { ReadRegion, SkippedRegion } from './structure';

/**
 * What leaves out the lines of a condition that is met.
 *
 * @param region - The condition.
 * @returns It as if it was not met, without its lines.
 */
export const asLeftOut = ({ place, opposite, end }: ReadRegion): SkippedRegion => ({
  place,
  end,
  needs: opposite,
  ways: [opposite],
  lines: new Map(),
});

/**
 * Finds the lines of a file that a condition leaves out.
 *
 * @param region - The condition.
 * @param file - The name of the file.
 * @returns Their numbers; none for a file that has no line in it.
 */
export const linesLeftOut = (region: Pick<SkippedRegion, 'lines'>, file: string): readonly number[] => [
  ...(region.lines.get(file) ?? []),
];

/** A condition, and the step its line is in. */
export interface PlacedRegion {
  /** The condition with the lines it leaves out. */
  readonly region: SkippedRegion;
  /** Where it stands. */
  readonly step: Step;
}

/**
 * Tells the lines with a condition apart, wherever their file is included.
 *
 * @param one - The condition.
 * @param one.region - Its place says it.
 */
export const spotOf = ({ region: { place } }: Pick<PlacedRegion, 'region'>): string => `${place.from}\t${place.file}`;

/** The conditions that some steps do not meet. */
export class PlacedRegions {
  /** All of them, in their order. */
  readonly all: readonly PlacedRegion[];
  private byFile: ReadonlyMap<string, readonly PlacedRegion[]> | null = null;
  private readonly byLine = new Map<string, ReadonlyMap<number, readonly PlacedRegion[]>>();
  private bySpot: ReadonlyMap<string, readonly PlacedRegion[]> | null = null;

  /**
   * Finds them.
   *
   * @param steps - Those of the document or of another reading.
   */
  constructor(steps: readonly Step[]) {
    this.all = steps.flatMap((step) => skippedRegionsIn([step.piece.found]).map((region) => ({ region, step })));
  }

  /**
   * Those that leave out some lines of a file.
   *
   * @param file - Its name.
   */
  of(file: string): readonly PlacedRegion[] {
    this.byFile ??= listsByKey(
      this.all.flatMap((one) => [...one.region.lines.keys()].map((name) => [name, one] as const)),
    );
    return this.byFile.get(file) ?? [];
  }

  /**
   * Those that leave out one of some lines of a file, in their order.
   *
   * @param file - Its name.
   * @param lines - The numbers of the lines.
   */
  around(file: string, lines: ReadonlySet<number>): readonly PlacedRegion[] {
    const byLine = this.byLine.get(file) ?? this.linesOf(file);
    this.byLine.set(file, byLine);
    const around = new Set([...lines].flatMap((line) => byLine.get(line) ?? []));
    return around.size < 2 ? [...around] : this.of(file).filter((one) => around.has(one));
  }

  private linesOf(file: string): ReadonlyMap<number, readonly PlacedRegion[]> {
    return listsByKey(this.of(file).flatMap((one) => linesLeftOut(one.region, file).map((line) => [line, one] as const)));
  }

  /**
   * Finds a condition again where its file is included once more further down.
   *
   * @param one - One of these.
   */
  behind(one: PlacedRegion): readonly PlacedRegion[] {
    this.bySpot ??= listsByKey(this.all.map((other) => [spotOf(other), other] as const));
    const again = this.bySpot.get(spotOf(one)) ?? [];
    return again.slice(again.indexOf(one) + 1);
  }
}
