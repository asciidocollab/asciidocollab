import { indexOrEnd } from './source-line';
import type { Range } from './stretches';

/** An image macro in a text. */
export interface InlineImage {
  /** All of it, from the name of the macro to the bracket that closes it. */
  readonly whole: Range;
  /** What it shows. */
  readonly target: Range;
}

const MACRO = 'image:';

const isBlank = (character: string): boolean => character.trim() === '';

/** The bracket that closes a list: one with a backslash in front of it does not (`InlineImageMacroRx`). */
function closingBracket(text: string, from: number): number {
  let at = text.indexOf(']', from);
  while (at > from && text[at - 1] === '\\') at = text.indexOf(']', at + 1);
  return at;
}

/**
 * Finds the image macros in a text (`Substitutors.subMacros`), wherever they stand. Each character is looked at a fixed
 * number of times.
 *
 * @param text - The text, of any number of lines.
 * @param start - Where to start.
 *
 * @yields {InlineImage} Each macro from left to right, but for those behind a backslash.
 */
export function* imagesWritten(text: string, start = 0): Generator<InlineImage> {
  let bracket = -1;
  let lineEnd = -1;
  for (let at = text.indexOf(MACRO, start); at !== -1; ) {
    const from = at + MACRO.length;
    const first = text.charAt(from);
    if (bracket < from) bracket = indexOrEnd(text, '[', from);
    if (lineEnd < from) lineEnd = indexOrEnd(text, '\n', from);
    if (bracket === text.length) return;
    let end = from;
    if (first !== ':' && first !== '[' && !isBlank(first) && bracket < lineEnd && !isBlank(text.charAt(bracket - 1))) {
      const closing = closingBracket(text, bracket + 1);
      if (closing === -1) return;
      end = closing + 1;
      if (text[at - 1] !== '\\') yield { whole: [at, end], target: [from, bracket] };
    }
    at = text.indexOf(MACRO, end);
  }
}
