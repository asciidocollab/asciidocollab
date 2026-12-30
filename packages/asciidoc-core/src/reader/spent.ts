import { MAX_INCLUDE_EXPANSIONS, MAX_INCLUDED_CHARACTERS } from './include-selection';

/** How much of what is limited a document has used so far, and what else it counts. */
export interface Spent {
  /** How many files were included. */
  includes: number;
  /** How many characters these have, with the blanks an `indent` adds. */
  characters: number;
  /** How many copies of table cells were asked for. */
  copiedCells: number;
  /** How many lines were read again for such copies. */
  copiedLines: number;
  /** By how many characters the values of entries are longer than what is written, for the references in them. */
  grownCharacters: number;
  /** How many ids there were. No limit is set to them, but the first one is looked up twice. */
  ids: number;
}

/** What a piece is said to have looked at where it depends on whether the first id of the document stands in it. No attribute is called so. */
export const ASKED_FOR_ID = { first: '\tfirst id', later: '\tlater id' } as const;

/** What of that a piece may not have looked at that comes below others. */
export const otherIdBelow = ({ ids }: Pick<Spent, 'ids'>): string => (ids === 0 ? ASKED_FOR_ID.later : ASKED_FOR_ID.first);

/** How many copies of cells one document can ask for. Behind that a cell stands once. */
export const MAX_COPIED_CELLS = 100_000;

/** How many lines are read again at most for copies of cells. */
export const MAX_COPIED_LINES = 100_000;

/**
 * By how much the values of a document may grow before they are no longer kept with the places that show them. A value
 * made of others is longer than what is written.
 */
export const MAX_GROWN_CHARACTERS = 4_000_000;

/** Starts to count. */
export const nothingSpent = (): Spent => ({ includes: 0, characters: 0, copiedCells: 0, copiedLines: 0, grownCharacters: 0, ids: 0 });

/**
 * Whether the places read next keep their values.
 *
 * @param spent - What was used so far.
 */
export const keepsValues = ({ grownCharacters }: Pick<Spent, 'grownCharacters'>): boolean => grownCharacters <= MAX_GROWN_CHARACTERS;

/**
 * Whether one more file may be included.
 *
 * @param spent - What was used so far.
 * @returns False once there are too many of them, or too many characters in them.
 */
export const canInclude = ({ includes, characters }: Spent): boolean => includes < MAX_INCLUDE_EXPANSIONS && characters < MAX_INCLUDED_CHARACTERS;

/**
 * Whether a limit is reached. What it leaves out depends on all that stands above.
 *
 * @param spent - What a whole document has used.
 * @returns True where some of the document may be missing for it.
 */
export const isAtLimit = (spent: Spent): boolean => !canInclude(spent) || spent.copiedCells >= MAX_COPIED_CELLS || spent.copiedLines >= MAX_COPIED_LINES;

/**
 * Adds what a piece uses of the limits.
 *
 * @param sum - What was used so far.
 * @param spent - What comes on top.
 */
export function addSpent(sum: Spent, spent: Spent): void {
  sum.includes += spent.includes;
  sum.characters += spent.characters;
  sum.copiedCells += spent.copiedCells;
  sum.copiedLines += spent.copiedLines;
  sum.grownCharacters += spent.grownCharacters;
  sum.ids += spent.ids;
}

/** What was used between two places. */
export const differenceOf = (now: Spent, before: Spent): Spent => ({
  includes: now.includes - before.includes, characters: now.characters - before.characters, copiedCells: now.copiedCells - before.copiedCells, copiedLines: now.copiedLines - before.copiedLines, grownCharacters: now.grownCharacters - before.grownCharacters, ids: now.ids - before.ids,
});
