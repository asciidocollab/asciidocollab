import type { ConditionAnswers } from './conditions';
import { linesLeftOut, spotOf, type PlacedRegion } from './placed-regions';

/**
 * The answers of a reading with those that open a region in it.
 *
 * @param answers - What the reading was told, with which the region is left out.
 * @param way - What the region needs.
 * @returns Null where the two contradict each other.
 */
export function answersWith(answers: ConditionAnswers, way: ConditionAnswers): ConditionAnswers | null {
  for (const [name, answer] of way) {
    const known = answers.get(name);
    // An attribute that has only to be set can have any value.
    if (known !== undefined && !(known === true && typeof answer === 'string')) return null;
  }
  return new Map([...answers, ...way]);
}

const placeOf = (one: PlacedRegion): string => `${one.region.place.repeat}\t${spotOf(one)}`;

/** The conditions of a reading and those that were known before. */
export interface JoinedConditions {
  /** Those that have come up for the first time. */
  readonly within: readonly PlacedRegion[];
  /** All of them, with what they need in this reading. */
  readonly all: readonly PlacedRegion[];
}

/**
 * Adds the conditions of another reading to those that are known.
 *
 * @param known - The conditions so far.
 * @param found - Those that the other reading does not meet.
 * @returns The new ones, and all.
 */
export function withRegions(known: readonly PlacedRegion[], found: readonly PlacedRegion[]): JoinedConditions {
  const again = new Map<string, PlacedRegion>();
  for (const one of found) again.set(placeOf(one), one);
  const before = new Set(known.map((one) => placeOf(one)));
  const within = found.filter((one) => !before.has(placeOf(one)));
  return { within, all: [...known.map((one) => again.get(placeOf(one)) ?? one), ...within] };
}

/**
 * By the number of a line that is looked for, what the conditions around it need, as far as they are known. Lines in the
 * same conditions share one and the same map.
 */
export type NeedsOfLines = ReadonlyMap<number, ConditionAnswers>;

/**
 * Adds what some conditions need to what is known of the lines in them.
 *
 * @param conditions - Those that have left the lines out in a reading.
 * @param known - What the lines need so far.
 * @param file - The file of the lines.
 * @param answers - What that reading was told.
 * @returns The same with more needs. A line that had all it needs in that reading is given up, as nothing else is known to show it.
 */
export function withNeedsOf(
  conditions: readonly PlacedRegion[],
  known: NeedsOfLines,
  file: string,
  answers: ConditionAnswers,
): NeedsOfLines {
  const all = new Map(known);
  for (const { region } of conditions) {
    const joined = new Map<ConditionAnswers, ConditionAnswers>();
    for (const line of linesLeftOut(region, file)) {
      const needs = all.get(line);
      if (needs === undefined) continue;
      const both = joined.get(needs) ?? new Map([...region.needs, ...needs]);
      joined.set(needs, both);
      all.set(line, both);
    }
  }
  const isGivenUp = (line: number, needs: ConditionAnswers): boolean => {
    const hasNothingNew = needs.size === known.get(line)?.size;
    return hasNothingNew && [...needs].every(([name, answer]) => answers.get(name) === answer);
  };
  return new Map([...all].filter(([line, needs]) => !isGivenUp(line, needs)));
}
