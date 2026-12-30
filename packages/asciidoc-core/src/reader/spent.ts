import { MAX_INCLUDE_EXPANSIONS, MAX_INCLUDED_CHARACTERS } from './include-selection';

/** How much of what is limited a document has used so far. */
export interface Spent {
  /** How many files were included. */
  includes: number;
  /** How many characters these have, with the blanks an `indent` adds. */
  characters: number;
  /** How many copies of table cells were asked for. */
  copiedCells: number;
  /** How many lines were read again for such copies. */
  copiedLines: number;
}

/** How many copies of cells one document can ask for. Behind that a cell stands once. */
export const MAX_COPIED_CELLS = 100_000;

/** How many lines are read again at most for copies of cells. */
export const MAX_COPIED_LINES = 100_000;

/** Starts to count. */
export const nothingSpent = (): Spent => ({ includes: 0, characters: 0, copiedCells: 0, copiedLines: 0 });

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
}

/** What was used between two places. */
export const differenceOf = (now: Spent, before: Spent): Spent => ({
  includes: now.includes - before.includes, characters: now.characters - before.characters, copiedCells: now.copiedCells - before.copiedCells, copiedLines: now.copiedLines - before.copiedLines,
});
