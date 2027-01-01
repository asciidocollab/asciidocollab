import { behindCharacter } from './source-line';

/** A stretch of a text, from its first character to the one behind its last. */
export type Range = readonly [from: number, to: number];

/** What stands in the place of a stretch, which ends before a character. */
export interface Replaced {
  /** The index behind the stretch. */
  readonly to: number;
  /** What the text has there now. */
  readonly by: string;
}

/**
 * Prepares to ask again and again for the next place a pattern matches. Asked from left to right, all answers together
 * look at each character once.
 *
 * @param text - The text that is searched.
 * @param pattern - Matches a few characters, such as those that close something.
 * @returns A function that finds the first match from an index on, or undefined.
 */
export function nextOf(text: string, pattern: RegExp): (from: number) => Range | undefined {
  let search: RegExp | null = null;
  let asked = Infinity;
  let next: Range | undefined;
  return (from) => {
    if (from < asked || (next !== undefined && next[0] < from)) {
      asked = from;
      search ??= new RegExp(pattern);
      search.lastIndex = from;
      const match = search.exec(text);
      next = match === null ? undefined : [match.index, search.lastIndex];
    }
    return next;
  };
}

/**
 * Replaces the stretches of a text that something opens and something else closes, from left to right.
 *
 * @param text - Where they stand.
 * @param opener - Matches what opens one.
 * @param replace - Gets the match and the index behind it, and says null where nothing closes it.
 * @returns All of it, with something else where they stood.
 */
export function replaceStretches(text: string, opener: RegExp, replace: (match: RegExpExecArray, end: number) => Replaced | null): string {
  if (text.search(opener) === -1) return text;
  const search = new RegExp(opener);
  let shown = '';
  let copied = 0;
  for (let match = search.exec(text); match !== null; match = search.exec(text)) {
    const replaced = replace(match, search.lastIndex);
    search.lastIndex = replaced?.to ?? behindCharacter(text, match.index);
    if (replaced === null) continue;
    shown += text.slice(copied, match.index) + replaced.by;
    copied = replaced.to;
  }
  return shown + text.slice(copied);
}
