import { MAX_INCLUDE_EXPANSIONS, MAX_INCLUDED_CHARACTERS } from './include-selection';

/** How much of what is limited a document has used so far, and what else it counts. */
export interface Spent {
  /** How many files were included. */
  includes: number;
  /** How many characters these have, with the blanks an `indent` adds. */
  characters: number;
  /** How many characters the files have of which only a part was taken: each time, all of the file is looked through. */
  searched: number;
  /** How many files were left out for one of these limits. */
  refused: number;
  /** How many lines the files have, and how often attributes were used. Only a server sets a limit to them. */
  taken: number;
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

/** How many characters are looked through at most for parts of files: each time, all of the file counts. */
export const MAX_SEARCHED_CHARACTERS = 16 * MAX_INCLUDED_CHARACTERS;

/** How many of these characters take about as long as a line that is read. */
export const CHARACTERS_SEARCHED_AS_LINE = 8192;

/** How many copies of cells one document can ask for. Behind that a cell stands once. */
export const MAX_COPIED_CELLS = 100_000;

/** How many lines are read again at most for copies of cells. */
export const MAX_COPIED_LINES = 100_000;

/**
 * By how much the values of a document may grow before they are no longer kept with the places that show them. A value
 * made of others is longer than what is written.
 */
const MAX_GROWN_CHARACTERS = 4_000_000;

/** Starts to count. */
export const nothingSpent = (): Spent => ({
  includes: 0,
  characters: 0,
  searched: 0,
  refused: 0,
  taken: 0,
  copiedCells: 0,
  copiedLines: 0,
  grownCharacters: 0,
  ids: 0,
});

/**
 * Whether the places read next keep their values.
 *
 * @param spent - What was used so far.
 */
export const keepsValues = ({ grownCharacters }: Pick<Spent, 'grownCharacters'>): boolean => grownCharacters <= MAX_GROWN_CHARACTERS;

/**
 * Whether one more file is included, as `assembleIncludes` decides it for the render.
 *
 * @param spent - What was used so far.
 * @param size - How many characters it has.
 * @returns False where there are too many files, or too many characters in them with this one. A smaller file still can be.
 */
export const canInclude = ({ includes, characters }: Spent, size = 0): boolean =>
  includes < MAX_INCLUDE_EXPANSIONS && characters + size <= MAX_INCLUDED_CHARACTERS;

/**
 * Whether a limit is reached. What it leaves out depends on all that stands above.
 *
 * @param spent - What a whole document has used.
 * @returns True where some of the document may be missing for it.
 */
export const isAtLimit = (spent: Spent): boolean =>
  spent.refused > 0 ||
  spent.includes > MAX_INCLUDE_EXPANSIONS ||
  spent.characters > MAX_INCLUDED_CHARACTERS ||
  spent.searched > MAX_SEARCHED_CHARACTERS ||
  spent.copiedCells >= MAX_COPIED_CELLS ||
  spent.copiedLines >= MAX_COPIED_LINES;

/**
 * Adds what a piece uses of the limits.
 *
 * @param sum - What was used so far.
 * @param spent - What comes on top.
 */
export function addSpent(sum: Spent, spent: Spent): void {
  sum.includes += spent.includes;
  sum.characters += spent.characters;
  sum.searched += spent.searched;
  sum.refused += spent.refused;
  sum.taken += spent.taken;
  sum.copiedCells += spent.copiedCells;
  sum.copiedLines += spent.copiedLines;
  sum.grownCharacters += spent.grownCharacters;
  sum.ids += spent.ids;
}

/** What was used between two places. */
export const differenceOf = (now: Spent, before: Spent): Spent => ({
  includes: now.includes - before.includes,
  characters: now.characters - before.characters,
  searched: now.searched - before.searched,
  refused: now.refused - before.refused,
  taken: now.taken - before.taken,
  copiedCells: now.copiedCells - before.copiedCells,
  copiedLines: now.copiedLines - before.copiedLines,
  grownCharacters: now.grownCharacters - before.grownCharacters,
  ids: now.ids - before.ids,
});
