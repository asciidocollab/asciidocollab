import type { TextRange } from '../types';
import { currentNameOf, readEntryName } from './entry-names';

/**
 * Finds by the text alone where a file may have an answer to a question. A place too many costs time, as it is looked for
 * in every setting. One too few is an answer that nobody finds.
 */
export type PlacesIn = (content: string) => readonly number[];

/** The places where a question has no answer so far. No setting has to be read that could only answer it where it is answered. */
export class PlacesLeft {
  private readonly left = new Map<string, readonly number[]>();
  /** By file, where answers were found since the last look. */
  private readonly found = new Map<string, TextRange[]>();

  /**
   * Takes the places of a file, none of which has an answer.
   *
   * @param file - Its name.
   * @param places - Where they are, in any order.
   */
  add(file: string, places: readonly number[]): void {
    if (places.length > 0) this.left.set(file, places.toSorted((one, other) => one - other));
  }

  /**
   * Whether a file has some of them.
   *
   * @param file - Its name.
   */
  has(file: string): boolean {
    return this.left.has(file);
  }

  /**
   * Whether one of some files has any.
   *
   * @param isMeant - Says of a file whether it is one of these.
   */
  areIn(isMeant: (file: string) => boolean): boolean {
    return [...this.left.keys()].some((file) => isMeant(file));
  }

  /**
   * Takes note of an answer that no other reading can change.
   *
   * @param file - Where it stands.
   * @param range - Its place there.
   */
  note(file: string, range: TextRange): void {
    if (!this.left.has(file)) return;
    const found = this.found.get(file);
    if (found === undefined) this.found.set(file, [range]);
    else found.push(range);
  }

  /** Strikes out the places of all answers that were noted. */
  strikeOut(): void {
    for (const [file, ranges] of this.found) {
      const inOrder = ranges.toSorted((one, other) => one.from - other.from);
      let next = 0;
      let end = 0;
      const rest = (this.left.get(file) ?? []).filter((place) => {
        for (; next < inOrder.length && inOrder[next].from <= place; next++) end = Math.max(end, inOrder[next].to);
        return place >= end;
      });
      if (rest.length === 0) this.left.delete(file);
      else this.left.set(file, rest);
    }
    this.found.clear();
  }
}

/** What names an attribute behind a brace. */
const IN_BRACES = /\{(?:(?:set|counter2?):!?)?([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)/gu;

/** A condition with the attributes it asks for. It can start a table cell, or stand behind the mark at the top of a file. */
const CONDITION = /(?:ifn?def|endif)::([^\n[]*)/g;

/** An entry, which can also be the first line of a table cell. */
const ENTRY = /(?<![\p{L}\p{N}_:]):(!?[\p{L}\p{N}_][^:\n]*):/gu;

/**
 * Finds where attributes are set, referred to or asked for.
 *
 * @param isAsked - Whether somebody wants to know of an attribute, by its name in small letters.
 */
export function placesOfAttributes(isAsked: (name: string) => boolean): PlacesIn {
  // Asciidoctor keeps some attributes under a newer name than the one they are written with.
  const isMeant = (written: string): boolean => {
    const name = written.toLowerCase();
    return isAsked(name) || isAsked(currentNameOf(name));
  };
  return (content) => {
    const places: number[] = [];
    for (const { index, 0: whole, 1: name } of content.matchAll(IN_BRACES)) {
      if (isMeant(name)) places.push(index + whole.length - name.length);
    }
    for (const { index, 0: whole, 1: names } of content.matchAll(CONDITION)) {
      let from = index + whole.length - names.length;
      for (const name of names.split(/[+,]/)) {
        if (isMeant(name)) places.push(from);
        from += name.length + 1;
      }
    }
    for (const { index, 1: written } of content.matchAll(ENTRY)) {
      if (isMeant(readEntryName(written).name)) places.push(index + (written.startsWith('!') ? 2 : 1));
    }
    return places;
  };
}

/**
 * The marker of a title with the text up to what can end a table cell. A title can start a cell in the middle of a line,
 * and another cell can follow. A comparison is none.
 */
const MARKED = /(?<![^\n])ifeval::[^\n]*|(?<![=#])[=#]{1,6}[ \t]+([^|!,;:¦§\t\n]*)/g;

/** The start of a line that can be a title for the one below: no comment, directive or title with a marker. */
const TITLE_LINE = String.raw`(?<![^\n])\uFEFF?(?!\/\/|(?:ifn?def|ifeval|endif|include)::|[=#]{1,6}[ \t])(\S[^\n]*)`;
const COMMENTS_AND_CONDITIONS = String.raw`(?:\n(?:\/\/|(?:ifn?def|ifeval|endif)::)[^\n]*)*`;
const UNDERLINE = String.raw`(={2,}|-{2,}|~{2,}|\^{2,}|\+{2,})[ \t\r]*(?![^\n])`;

/**
 * A line with one below that underlines it. The render takes comments and conditions out before it looks for that, and the
 * underline can also stand in the file that is included next, or in the one around this one. Only a line feed ends a line.
 */
const UNDERLINED = new RegExp(
  String.raw`${TITLE_LINE}${COMMENTS_AND_CONDITIONS}(?:\n(?:include::|${UNDERLINE})|\n?(?![\s\S]))`,
  'g',
);

/** What makes another text of a title than its words: macros, links, lists of attributes, characters by name, index terms, `(C)`. */
const MADE_OTHERWISE = /[[\]<&\\$|]|\p{L}:\S|\(\(|\((?:C|R|TM)\)/u;

/** The start of a title that its id has the words of. A brace that is open at the end belongs to more than that. */
function plainStartOf(title: string): string {
  const at = title.search(MADE_OTHERWISE);
  const start = at === -1 ? title : title.slice(0, title.lastIndexOf(' ', at) + 1);
  const brace = start.lastIndexOf('{');
  return brace > start.lastIndexOf('}') ? start.slice(0, brace) : start;
}

const IN_WORDS = /[\p{L}\p{N}]+/gu;

/**
 * Whether an id has all words of a title one after the other, as far as these stay what they are. Behind the last one of
 * a title that is nothing but words there can only be a number.
 */
function hasWordsOf(title: string, id: string, start = plainStartOf(title)): boolean {
  const words = start.replaceAll(/\{[^{}]*\}/g, ' ').toLowerCase().match(IN_WORDS) ?? [];
  let to = id.length;
  for (const word of words.toReversed()) {
    const at = to < word.length ? -1 : id.lastIndexOf(word, to - word.length);
    if (at === -1) return false;
    to = at;
  }
  const last = words.at(-1) ?? '';
  const end = last === '' ? 0 : id.lastIndexOf(last) + last.length;
  return start !== title || title.includes('{') || !/\p{L}/u.test(id.slice(end));
}

function behindBlanks(content: string, from: number, blank = /[ \t]/): number {
  let at = from;
  while (at > 0 && blank.test(content.charAt(at - 1))) at--;
  return at;
}

/** What can stand in front of a title in the middle of a line: the end of a table cell, a quote, the mark at the top of a file. */
const IN_FRONT = /^$|[|!,;:¦§\t\n>\uFEFF]/;

/** Whether a title can start at a place, with blanks in front of it. A table can say what its cells end with. */
function canStartAt(content: string, index: number, hasSeparator: boolean): boolean {
  const before = content.charAt(behindBlanks(content, index) - 1);
  return IN_FRONT.test(before) || (hasSeparator && !/[\p{L}\p{N}]/u.test(before));
}

/** What of a line another one can underline, which has about as many characters: all of it, or the start of a table cell. */
function underlinedIn(text: string, underline: string, hasSeparator: boolean): string[] {
  const starts = [-1, 0, 1].map((more) => text.length - underline.length + more);
  const canStart = (start: number): boolean => start === 0 || (start > 0 && canStartAt(text, start, hasSeparator));
  return starts.filter((start) => canStart(start)).map((start) => text.slice(start));
}

/**
 * Finds the titles of which the render can make an id.
 *
 * @param id - What a cross reference is written with.
 */
export function placesOfTitles(id: string): PlacesIn {
  const inSmall = id.toLowerCase();
  const isTitle = (title: string, start?: string): boolean => /[\p{L}\p{N}_]/u.test(title) && hasWordsOf(title, inSmall, start);
  return (content) => {
    const places: number[] = [];
    const hasSeparator = content.includes('separator');
    for (const { index, 0: whole, 1: text } of content.matchAll(MARKED)) {
      if (text === undefined || !canStartAt(content, index, hasSeparator)) continue;
      const end = index + whole.length;
      const next = content.slice(end, end + 2);
      // Behind the text can be the rest of a macro, or another cell. The word in front of that can say how it is written.
      const isWhole = /^(?:\n|$)/.test(next) || (!hasSeparator && /^[,;\t]/.test(next));
      const certain = next.startsWith(':') ? text + next : text.slice(0, text.lastIndexOf(' ') + 1);
      if (hasWordsOf(isWhole ? text : `${certain}{`, inSmall)) places.push(end - text.length);
    }
    for (const { index, 1: text, 2: underline } of content.matchAll(UNDERLINED)) {
      // What only another file could underline is mostly a line of text, so that it has to have the words.
      if (underline === undefined) {
        if (isTitle(text, text)) places.push(index);
        continue;
      }
      const isAttributeList = /^\[.*\]$/.test(text);
      const titles = isAttributeList ? [] : underlinedIn(text.trimEnd(), underline, hasSeparator);
      if (titles.some((title) => isTitle(title))) places.push(index);
    }
    return places;
  };
}

const escaped = (text: string): string => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

const OPENS_ID = /(?:<<|\[\[|xref:|anchor:|[#=])$/;
const LONGEST_OPENER = 'anchor:'.length;

/** Where an id stands that an attribute can make. */
const MADE_ID = /(?:\[\[|anchor:|(?<!\])#|\bid[ \t]*=[ \t]*["']?)([^\]\n,[#]*)/g;

/**
 * Finds where an id is written, be it to give it or to lead there.
 *
 * @param id - As a cross reference has it.
 */
export function placesOfId(id: string): PlacesIn {
  const pattern = new RegExp(String.raw`${escaped(id)}(?![\p{L}\p{N}_-])`, 'gu');
  const inSmall = id.toLowerCase();
  const canMakeIt = (written: string): boolean => {
    if (!written.includes('{')) return false;
    // Of an attribute only the place counts. Behind the id can stand a role, an option or another attribute of the list.
    const [idAlone] = written.replaceAll(/\{[^{}]*\}/g, '{}').split(/[.%"'\s]/, 1);
    return hasWordsOf(idAlone, inSmall);
  };
  const placesOfMadeIds = (content: string): number[] => [...content.matchAll(MADE_ID)]
    .filter(([, written]) => canMakeIt(written))
    .map(({ index, 0: whole, 1: written }) => index + whole.length - written.length);
  return (content) => {
    const places: number[] = [];
    for (const { index } of content.matchAll(pattern)) {
      let end = behindBlanks(content, index, /\s/);
      if (/["']/.test(content.charAt(end - 1))) end = behindBlanks(content, end - 1);
      if (OPENS_ID.test(content.slice(Math.max(0, end - LONGEST_OPENER), end))) places.push(index);
    }
    return content.includes('{') ? [...places, ...placesOfMadeIds(content)] : places;
  };
}

/**
 * Finds where files are named.
 *
 * @param isAsked - Whether a target can name a file somebody wants to know of.
 * @param macros - What stands in front of the targets.
 */
export function placesOfTargets(isAsked: (target: string) => boolean, macros: readonly string[]): PlacesIn {
  const opener = macros.map((macro) => escaped(macro)).join('|');
  const run = new RegExp(String.raw`(?:${opener})[^[\n]*`, 'g');
  return (content) => {
    const places: number[] = [];
    for (const { index, 0: text } of content.matchAll(run)) {
      const starts = [...text.matchAll(new RegExp(opener, 'g'))].map(({ index: at, 0: { length } }) => at + length);
      for (const [number, from] of starts.entries()) {
        const target = text.slice(from, starts.at(number + 1));
        if ([target, target.split('>>', 1)[0], target.split(',', 1)[0]].some((one) => isAsked(one))) places.push(index + from);
      }
    }
    return places;
  };
}
