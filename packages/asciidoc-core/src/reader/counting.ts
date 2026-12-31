/** The last letters and digit of their kind, after which a count starts over and moves on the character before. */
const LAST_OF_KIND: ReadonlyMap<string, string> = new Map([['z', 'a'], ['Z', 'A'], ['9', '0']]);

const LAST_CHARACTER = 0x10_FF_FF;

const characterAfter = (character: string): string => String.fromCodePoint(Math.min(LAST_CHARACTER, Number(character.codePointAt(0)) + 1));

/**
 * The value of a counter after another one (`nextval`).
 *
 * @param value - The value so far, which is not empty.
 * @returns The next number, or `b` after `a` and `ba` after `az`.
 */
export function nextCount(value: string): string {
  const number = Number.parseInt(value, 10);
  if (String(number) === value) return String(number + 1);
  // From the end, and without taking the value apart: it can be long, and there can be many counts of it.
  let carried: string | null = null;
  let behind = '';
  for (let index = value.length - 1; index >= 0; index--) {
    const character = value.charAt(index);
    if (!/^[a-z\d]$/i.test(character)) {
      behind = character + behind;
      continue;
    }
    const first = LAST_OF_KIND.get(character);
    if (first === undefined) return value.slice(0, index) + characterAfter(character) + behind;
    behind = first + behind;
    carried ??= first;
  }
  if (carried !== null) return (carried === '0' ? '1' : carried) + behind;
  const [start, last = start] = value.slice(-2);
  return value.slice(0, value.length - last.length) + characterAfter(last);
}

/**
 * Counts on from a value, or starts to count where there is none or an empty one.
 *
 * @param current - The value so far.
 * @param seed - The first value that is asked for, if any is.
 */
export const countAfter = (current: string | undefined, seed: string | undefined): string => (current ? nextCount(current) : (seed ?? '1'));

/**
 * The whole number a text starts with, which is how the Ruby of Asciidoctor reads one.
 *
 * @param text - Any text.
 * @returns 0 for a text that starts with no number.
 */
export function wholeNumber(text: string): number {
  const number = Number.parseInt(text, 10);
  return Number.isNaN(number) ? 0 : number;
}
