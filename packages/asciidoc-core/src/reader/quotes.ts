import { nextOf, replaceStretches, type Range } from './stretches';

/** The markup of a longer text is not read. */
export const MAX_QUOTED_LENGTH = 1000;

/** What opens a quote, with the character in front, what closes it, and its element or the marks the render puts in their place. */
type Quote = readonly [opener: RegExp, closer: RegExp, by: string | readonly [open: string, close: string]];

/** The marks around a text, in the order they are looked for (`QUOTE_SUBS`). */
const QUOTES: readonly Quote[] = [
  [/()\\?(?:\[([^[\]]+)\])?\*\*/g, /\*\*/g, 'strong'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?\*(?=\S)/gu, /(?<=\S)\*(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, 'strong'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?"`(?=\S)/gu, /(?<=\S)`"(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, ['&#8220;', '&#8221;']],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:`}])(?:\[([^[\]]+)\])?'`(?=\S)/gu, /(?<=\S)`'(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, ['&#8216;', '&#8217;']],
  [/()\\?(?:\[([^[\]]+)\])?``/g, /``/g, 'code'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:"'`}])(?:\[([^[\]]+)\])?`(?=\S)/gu, /(?<=\S)`(?![\p{Alphabetic}\p{N}\p{Pc}"'`])/gu, 'code'],
  [/()\\?(?:\[([^[\]]+)\])?__/g, /__/g, 'em'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?_(?=\S)/gu, /(?<=\S)_(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, 'em'],
  [/()\\?(?:\[([^[\]]+)\])?##/g, /##/g, 'mark'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc}&;:}])(?:\[([^[\]]+)\])?#(?=\S)/gu, /(?<=\S)#(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, 'mark'],
  [/()\\?(?:\[([^[\]]+)\])?\^(?=\S[^\s^]*\^)/g, /\^/g, 'sup'],
  [/()\\?(?:\[([^[\]]+)\])?~(?=\S[^\s~]*~)/g, /~/g, 'sub'],
];

/** The same in the compatibility mode, where other marks stand for quotes and code. */
const COMPATIBLE_QUOTES: readonly Quote[] = [
  ...QUOTES.slice(0, 2),
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?``(?=\S)/gu, /(?<=\S)''(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, ['&#8220;', '&#8221;']],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?'(?=\S)/gu, /(?<=\S)'(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, 'em'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?`(?=\S)/gu, /(?<=\S)'(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, ['&#8216;', '&#8217;']],
  [/()\\?(?:\[([^[\]]+)\])?\+\+/g, /\+\+/g, 'code'],
  [/(^|[^\p{Alphabetic}\p{N}\p{Pc};:}])(?:\[([^[\]]+)\])?\+(?=\S)/gu, /(?<=\S)\+(?![\p{Alphabetic}\p{N}\p{Pc}])/gu, 'code'],
  ...QUOTES.slice(6),
];

/** The roles and the id in front of a mark, in their short form. */
const SHORT_FORM = /^(?:\.([^#]*))?(?:#([^.]*)\.?(.*))?$/s;

/**
 * Gives the tags of an element as they stand on the page.
 *
 * @param element - Its name.
 * @param list - What stands in brackets in front of the marks: roles and an id, of which only the first value counts.
 * @returns Both tags, which are empty for a list that names nothing in front of `#`.
 */
export function tagsOf(element: string, list?: string): readonly [open: string, close: string] {
  const [written] = (list ?? '').split(',', 1).map((first) => first.trim());
  const [, before = '', id = '', behind = ''] = SHORT_FORM.exec(written) ?? [];
  const role = SHORT_FORM.test(written) ? [before, behind].filter((roles) => roles !== '').join('.').replaceAll('.', ' ').trimStart() : written;
  const given = (id === '' ? '' : ` id="${id}"`) + (role === '' ? '' : ` class="${role}"`);
  const name = element === 'mark' && list !== undefined ? 'span' : element;
  return name === 'span' && given === '' ? ['', ''] : [`<${name}${given}>`, `</${name}>`];
}

/**
 * Puts tags in the place of the marks around parts of a text (`Substitutors.subQuotes`).
 *
 * @param text - What holds the marks.
 * @param isCompatible - Whether the marks mean what they did in older documents.
 * @param tags - Gives the tags for an element, and for the list in front of its marks where it has one.
 * @returns The text with tags. A mark behind a backslash only loses that.
 */
export function withQuotes(
  text: string,
  isCompatible: boolean,
  tags: (element: string, list?: string) => readonly [open: string, close: string] = tagsOf,
): string {
  let shown = text;
  for (const [opener, closer, by] of isCompatible ? COMPATIBLE_QUOTES : QUOTES) {
    const searched = shown;
    const closing = nextOf(searched, closer);
    shown = replaceStretches(searched, opener, ({ index, 0: opened, 1: before, 2: list }, end) => {
      const closed = closing(end + 1);
      if (closed === undefined) return null;
      const [to, behind] = closed;
      const [open, close] = typeof by === 'string' ? tags(by, list) : by;
      const quoted = open + searched.slice(end, to) + close;
      if (!opened.startsWith('\\')) return { to: behind, by: before + quoted };
      return {
        to: behind,
        by: before !== '' && list !== undefined ? `[${list}]${quoted}` : searched.slice(index + 1, behind),
      };
    });
  }
  return shown;
}

/** Stands for a character of a tag: like that, it is none of a word. */
const OF_TAG = '>';

/**
 * Finds the lists in brackets in front of such marks, whose references are replaced along with the marks
 * (`Substitutors.parseQuotedTextAttributes`).
 *
 * @param text - The text, with something else in the place of its passthroughs.
 * @param isCompatible - Whether the marks mean what they did in older documents.
 * @returns What stands between the brackets, in the order the marks are replaced.
 */
export function listsOfQuotes(text: string, isCompatible: boolean): Range[] {
  const lists: Range[] = [];
  if (!text.includes('[')) return lists;
  let shown = text;
  for (const [opener, closer] of isCompatible ? COMPATIBLE_QUOTES : QUOTES) {
    const searched = shown;
    const closing = nextOf(searched, closer);
    // Each mark keeps its length, so that all that is left stays where it is.
    shown = replaceStretches(searched, opener, ({ index, 0: opened, 1: before, 2: list }, end) => {
      const closed = closing(end + 1);
      if (closed === undefined) return null;
      const [to, behind] = closed;
      if (opened.startsWith('\\')) return { to: behind, by: OF_TAG + searched.slice(index + 1, behind) };
      const from = index + before.length + 1;
      if (list !== undefined) lists.push([from, from + list.length]);
      return { to: behind, by: before + OF_TAG.repeat(end - index - before.length) + searched.slice(end, to) + OF_TAG.repeat(behind - to) };
    });
  }
  return lists;
}
