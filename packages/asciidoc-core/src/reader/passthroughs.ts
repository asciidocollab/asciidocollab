import { behindCharacter } from './source-line';
import { nextOf, type Range } from './stretches';
import { BASIC_SUBSTITUTIONS, NORMAL_SUBSTITUTIONS, resolveSubstitutions, type Substitution } from './substitutions';

/** The parts of a text that go through steps of their own, such as `+text+` or `pass:[text]`. */
export interface Passthroughs {
  /** What stands between their marks, from left to right. */
  readonly all: readonly Range[];
  /** Those among them whose attribute references are replaced, once those of the text around them are. */
  readonly replaced: readonly Range[];
  /** Those among them whose macros are read, each with its own steps. */
  readonly read: readonly SteppedRange[];
  /** The lists in brackets in front of the marks, whose references are replaced before all others. */
  readonly lists: readonly Range[];
  /** The text with other characters in the place of all that, as many as there were. */
  readonly around: string;
}

/** A stretch of a text with steps of its own. */
interface SteppedRange {
  readonly range: Range;
  readonly steps: readonly Substitution[];
}

/** One that a search found, or marks that a backslash keeps from being one. */
/** A backslash that is left out. */
interface Backslash {
  readonly at: number;
  /** The start of the list in front of it, or its own place without one. */
  readonly listFrom: number;
}

/** A passthrough. */
interface Taken {
  /** The first character of it, with its marks. */
  readonly from: number;
  /** What stands between them. */
  readonly text: Range;
  /** What is done to that. */
  readonly steps: readonly Substitution[];
}

interface Found {
  /** Behind its last character, where the search goes on. */
  readonly end: number;
  /** Null for marks behind a backslash. */
  readonly taken: Taken | null;
  readonly backslash: Backslash | null;
  /** What stands between two pluses in the compatibility mode, which mean nothing but keep the marks inside to themselves. */
  readonly apart?: Range;
}

/** Marks that a backslash keeps from being a passthrough. */
const escaped = (end: number, backslash: Backslash): Found => ({ end, taken: null, backslash });

/** Decides what a match that opens a passthrough is, and says null where nothing closes it. */
type Finder = (match: RegExpExecArray, end: number) => Found | null;

/** Stands for the characters of a passthrough once it is found: neither a blank, nor part of a word or a mark. */
const TAKEN = '\u{96}';

/** What opens a passthrough that can stand anywhere: two or three marks, or a macro (`InlinePassMacroRx`). */
const ANYWHERE = /(?:(\\?)\[([^[\]]+)\])?(\\{0,2})(\+\+\+?|\$\$)|(\\?)pass:([a-z]+(?:,[a-z-]+)*)?\[/g;

/** What opens one between single marks, which cannot start in a word (`InlinePassRx`). */
const SINGLE = /(?:^|[^\p{Alphabetic}\p{N}\p{Pc};:\\])\[((?:[^[\]]+ )?x-)\]`|(^|[^\p{Alphabetic}\p{N}\p{Pc};:\\]|\\(?=\[))(?:\[([^[\]]+)\](\\?))?\+|()\\\+/gmu;

/** The same in the compatibility mode, which a document with an underlined title is read in. */
const SINGLE_COMPATIBLE = /()(^|[^\p{Alphabetic}\p{N}\p{Pc}`])(?:\[([^[\]]+)\](\\?))?`/gmu;

/** What closes those that can stand anywhere. */
const CLOSING_BRACKET = /(?<!\\)\]/g;
const CLOSING_MARKS = { '++': /\+\+/g, '+++': /\+{3}/g, $$: /\$\$/g };

/** What closes one between single marks. */
const CLOSING_PLUS = /(?<=\S)\+(?![\p{Alphabetic}\p{N}\p{Pc}])/gu;
const CLOSING_BACKTICK = /(?<=\S)`(?![\p{Alphabetic}\p{N}\p{Pc}])/gu;
const CLOSING_BACKTICK_COMPATIBLE = /(?<=\S)`(?![\p{Alphabetic}\p{N}\p{Pc}`])/gu;

/** What opens a formula (`InlineStemMacroRx`). */
const FORMULA = /(\\?)(?:stem|latexmath|asciimath):([a-z]+(?:,[a-z-]+)*)?\[/g;

const INKED = /\S/;

/** Without any of these there is no passthrough. */
const MARK = /[+`$[]/;
const NO_PASSTHROUGHS: Omit<Passthroughs, 'around'> = { all: [], replaced: [], read: [], lists: [] };

/** Whether the list in front of the marks asks for their old meaning, in which the text goes through the usual steps. */
const isOldForm = (list: string | undefined): boolean => list === 'x-' || list?.endsWith(' x-') === true;

/** Finds the passthroughs that can stand anywhere, and those of macros. */
function markedIn(text: string, isCompatible: boolean): Finder {
  const closingBracket = nextOf(text, CLOSING_BRACKET);
  const closingMarks = new Map(Object.entries(CLOSING_MARKS).map(([mark, pattern]) => [mark, nextOf(text, pattern)]));
  const macroAt: Finder = ({ index, 5: slash, 6: steps }, end) => {
    const to = closingBracket(end)?.[0];
    if (to === undefined) return null;
    if (slash) return escaped(to + 1, { at: index, listFrom: index });
    const taken: Taken = { from: index, text: [end, to], steps: resolveSubstitutions(steps, [], 'inline') };
    return { end: to + 1, taken, backslash: null };
  };
  return (match, end) => {
    const { 4: marks } = match;
    if (marks === undefined) return macroAt(match, end);
    const start = end - marks.length;
    // Three marks that nothing closes are two and one that belongs to the text.
    for (const mark of marks === '+++' ? [marks, '++'] : [marks]) {
      const from = start + mark.length;
      const to = closingMarks.get(mark)?.(from)?.[0];
      if (to === undefined) continue;
      if (isCompatible && mark === '++') return { end: to + 2, taken: null, backslash: null, apart: [from, to] };
      return betweenMarks(match, start, mark, [from, to]);
    }
    return null;
  };
}

/** What stands between two or three marks, by the list and the backslashes in front of them. */
function betweenMarks(match: RegExpExecArray, start: number, mark: string, text: Range): Found {
  const { index, 1: before, 2: list, 3: slashes } = match;
  const end = text[1] + mark.length;
  const listFrom = start - slashes.length - (list === undefined ? 0 : list.length + 2);
  if (slashes !== '') return escaped(end, { at: start - 1, listFrom: list === undefined ? start - 1 : listFrom });
  if (before) {
    const taken = { from: start, text, steps: stepsBetween(mark, undefined) };
    return { end, taken, backslash: { at: index, listFrom: index } };
  }
  return { end, taken: { from: listFrom, text, steps: stepsBetween(mark, list) }, backslash: null };
}

/** What is done to a text between two or three marks. */
function stepsBetween(mark: string, list: string | undefined): readonly Substitution[] {
  if (mark === '+++') return [];
  return mark === '++' && isOldForm(list) ? NORMAL_SUBSTITUTIONS : BASIC_SUBSTITUTIONS;
}

/** Finds the passthroughs between single marks. */
function singleIn(text: string, isCompatible: boolean): Finder {
  const closingPlus = nextOf(text, CLOSING_PLUS);
  const closingBacktick = nextOf(text, isCompatible ? CLOSING_BACKTICK_COMPATIBLE : CLOSING_BACKTICK);
  const canStart = (first: string): boolean => INKED.test(first) && !(isCompatible && first === '`');
  return (match, end) => {
    const { index, 1: oldList } = match;
    // A plus in front of an old list, which can only be at the start of a line, opens one itself.
    if (oldList && text[index] === '+' && (text[index - 1] ?? '\n') === '\n') {
      const to = closingPlus(index + 2)?.[0];
      if (to !== undefined) {
        const taken: Taken = { from: index, text: [index + 1, to], steps: BASIC_SUBSTITUTIONS };
        return { end: to + 1, taken, backslash: null };
      }
    }
    if (!canStart(text[end] ?? ' ')) return null;
    const isPlus = text[end - 1] === '+';
    const to = (isPlus ? closingPlus : closingBacktick)(end + 1)?.[0];
    return to === undefined ? null : betweenSingle(match, [end, to], { isPlus, isCompatible });
  };
}

/** What stands between two single marks, by the list and the backslashes in front of them. */
function betweenSingle(
  match: RegExpExecArray,
  text: Range,
  { isPlus, isCompatible }: { readonly isPlus: boolean; readonly isCompatible: boolean },
): Found {
  const { index, 1: oldList, 2: before, 3: list, 4: slash, 5: isEscaped } = match;
  const mark = text[0] - 1;
  const end = text[1] + 1;
  const written = list ?? (oldList || undefined);
  const listFrom = mark - (slash ? 1 : 0) - (written === undefined ? 0 : written.length + 2);
  if (slash) return escaped(end, { at: mark - 1, listFrom });
  const atStart = { at: index, listFrom: index };
  if (isEscaped !== undefined) return escaped(end, atStart);
  if (before === '\\') {
    if (!isCompatible || list === undefined) return escaped(end, atStart);
    return { end, taken: { from: mark, text, steps: BASIC_SUBSTITUTIONS }, backslash: atStart };
  }
  const steps = isPlus && isOldForm(list) ? NORMAL_SUBSTITUTIONS : BASIC_SUBSTITUTIONS;
  return { end, taken: { from: listFrom, text, steps }, backslash: null };
}

/** Finds formulas, whose text has at least one character. */
function formulasIn(text: string): Finder {
  const closing = nextOf(text, CLOSING_BRACKET);
  return ({ index, 1: slash, 2: steps }, end) => {
    const to = closing(end + 1)?.[0];
    if (to === undefined) return null;
    if (slash) return escaped(to + 1, { at: index, listFrom: index });
    const taken: Taken = {
      from: index,
      text: [end, to],
      steps: resolveSubstitutions(steps, BASIC_SUBSTITUTIONS, 'inline'),
    };
    return { end: to + 1, taken, backslash: null };
  };
}

const inOrder = (one: Range, other: Range): number => one[0] - other[0];

const moved = ([from, to]: Range, by: number): Range => [from + by, to + by];

/** The parts of a stretch that are in none of some others, which are given from left to right. */
function* outside([start, end]: Range, others: readonly Range[]): Generator<Range> {
  let from = start;
  for (const [at, to] of others) {
    if (at > from) yield [from, at];
    from = to;
  }
  if (end > from) yield [from, end];
}

/** What to put in the place of a backslash, so that the characters around it still see each other as far as it matters. */
function standIn(text: string, { at, listFrom }: Backslash, copied: number): string {
  const before = text[listFrom - 1] ?? '\n';
  if (listFrom > copied && !'+`$'.includes(before)) return before;
  const behind = text[at + 1];
  return listFrom === at && /[a-z]/.test(behind) ? behind : TAKEN;
}

/** Finds the passthroughs of one search, from left to right. */
function* foundBy(text: string, pattern: RegExp, find: Finder): Generator<Found> {
  if (text.search(pattern) === -1) return;
  const opener = new RegExp(pattern);
  for (let match = opener.exec(text); match !== null; match = opener.exec(text)) {
    const found = find(match, opener.lastIndex);
    opener.lastIndex = Math.max(found?.end ?? 0, behindCharacter(text, match.index));
    if (found !== null) yield found;
  }
}

/** What to put in the place of what a search found. */
interface Replacements {
  /**
   * Gives the text up to a backslash that is left out.
   *
   * @param backslash - Where it stands.
   * @param copied - The index of the first character that is not copied yet.
   */
  readonly upTo: (backslash: Backslash, copied: number) => string;
  /**
   * Gives a text between two pluses in the compatibility mode.
   *
   * @param range - Where that text stands.
   */
  readonly apart: (range: Range) => string;
  /**
   * Gives what stands for a passthrough.
   *
   * @param inner - Its text, without the marks.
   * @param steps - What is done to that.
   * @param whole - All of it.
   */
  readonly taken: (inner: Range, steps: readonly Substitution[], whole: Range) => string;
}

function replaceFound(text: string, found: Iterable<Found>, by: Replacements): string {
  let left = '';
  let copied = 0;
  for (const { end, taken, backslash, apart } of found) {
    if (backslash !== null) {
      left += by.upTo(backslash, copied);
      copied = backslash.at + 1;
    }
    if (apart !== undefined) {
      left += text.slice(copied, apart[0]) + by.apart(apart);
      copied = apart[1];
    }
    if (taken === null) continue;
    left += text.slice(copied, taken.from) + by.taken(taken.text, taken.steps, [taken.from, end]);
    copied = end;
  }
  return left + text.slice(copied);
}

/** What opens some passthroughs, and what finds them in a text. */
type Search = readonly [pattern: RegExp, finderIn: (text: string) => Finder];

/** The searches, each of which goes over what those before it left. */
const searchesOf = (isCompatible: boolean): readonly Search[] => [
  [ANYWHERE, (text) => markedIn(text, isCompatible)],
  [isCompatible ? SINGLE_COMPATIBLE : SINGLE, (text) => singleIn(text, isCompatible)],
  [FORMULA, formulasIn],
];

/**
 * Puts something else in the place of the passthroughs of a text, and leaves out the backslashes that keep others from
 * being one.
 *
 * @param text - Where they stand.
 * @param isCompatible - Whether the attribute `compat-mode` is set.
 * @param standInFor - Gives what stands there, by the text between the marks and what is done to it.
 * @returns All of it but for the marks and what they enclose.
 */
export function withoutPassthroughs(
  text: string,
  isCompatible: boolean,
  standInFor: (inner: string, steps: readonly Substitution[]) => string,
): string {
  let left = text;
  for (const [pattern, finderIn] of searchesOf(isCompatible)) {
    const searched = left;
    left = replaceFound(searched, foundBy(searched, pattern, finderIn(searched)), {
      upTo: ({ at }, copied) => searched.slice(copied, at),
      apart: (range) => withoutPassthroughs(searched.slice(...range), isCompatible, standInFor),
      taken: (inner, steps) => standInFor(searched.slice(...inner), steps),
    });
  }
  return left;
}

/**
 * Takes passthroughs out of a text with one search after the other, each of which sees what those before it left. The
 * text keeps its length, so that every character stays where it is but for a list that moves over a left out backslash.
 */
class PassthroughSearch {
  private readonly all: Range[] = [];
  private readonly replaced: Range[] = [];
  private readonly withMacros: SteppedRange[] = [];
  private readonly lists: Range[] = [];
  /** What the searches so far took, with the marks, from left to right. */
  private taken: Range[] = [];

  constructor(private text: string, private readonly isCompatible: boolean) {}

  read(): Passthroughs {
    this.takeAll();
    return {
      all: this.all.toSorted(inOrder),
      replaced: this.replaced.toSorted(inOrder),
      read: this.withMacros.toSorted((one, other) => inOrder(one.range, other.range)),
      lists: this.lists.toSorted(inOrder),
      around: this.text,
    };
  }

  private takeAll(): void {
    for (const [pattern, finderIn] of searchesOf(this.isCompatible)) this.search(pattern, finderIn(this.text));
  }

  private search(pattern: RegExp, find: Finder): void {
    const { text, taken } = this;
    const now: Range[] = [];
    let next = 0;
    this.text = replaceFound(text, foundBy(text, pattern, find), {
      upTo: (backslash, copied) => {
        const { at, listFrom } = backslash;
        return text.slice(copied, listFrom) + standIn(text, backslash, copied) + text.slice(listFrom, at);
      },
      apart: ([start, end]) => {
        const inside = new PassthroughSearch(text.slice(start, end), this.isCompatible);
        inside.takeAll();
        for (const range of inside.taken) now.push(moved(range, start));
        this.addAllOf(inside, start);
        return inside.text;
      },
      taken: (inner, steps, whole) => {
        for (let before = taken[next]; before !== undefined && before[1] <= inner[0]; before = taken[++next]) now.push(before);
        const start = next;
        while ((taken[next]?.[0] ?? Infinity) < inner[1]) next++;
        this.keep(inner, taken.slice(start, next), steps);
        if (text[whole[0]] === '[') this.lists.push([whole[0] + 1, text.indexOf(']', whole[0])]);
        now.push(whole);
        return TAKEN.repeat(whole[1] - whole[0]);
      },
    });
    this.taken = [...now, ...taken.slice(next)];
  }

  /** Adds what was found in a part of the text, which starts at a place. */
  private addAllOf(part: PassthroughSearch, start: number): void {
    for (const range of part.all) this.all.push(moved(range, start));
    for (const range of part.replaced) this.replaced.push(moved(range, start));
    for (const range of part.lists) this.lists.push(moved(range, start));
    for (const { range, steps } of part.withMacros) this.withMacros.push({ range: moved(range, start), steps });
  }

  /** Notes the text of a passthrough, without those in it that were found before or that its own steps find. */
  private keep(inner: Range, before: readonly Range[], steps: readonly Substitution[]): void {
    for (const range of outside(inner, before)) this.all.push(range);
    const hasMacros = steps.includes('macros');
    if (!hasMacros && !steps.includes('attributes')) return;
    const own = hasMacros ? passthroughsIn(this.text.slice(...inner), this.isCompatible) : NO_PASSTHROUGHS;
    const others = [...before, ...own.all.map((range) => moved(range, inner[0]))].toSorted(inOrder);
    if (hasMacros) {
      for (const range of outside(inner, others)) this.withMacros.push({ range, steps });
    }
    for (const { range, steps: its } of own.read) this.withMacros.push({ range: moved(range, inner[0]), steps: its });
    if (!steps.includes('attributes')) return;
    for (const range of outside(inner, others)) this.replaced.push(range);
    for (const range of own.replaced) this.replaced.push(moved(range, inner[0]));
  }
}

/**
 * Finds the passthroughs of a text (`Substitutors.extractPassthroughs`).
 *
 * @param text - The whole text, as a passthrough can go over several lines.
 * @param isCompatible - Whether the attribute `compat-mode` is set.
 * @returns What they keep from the steps of the text.
 */
export function passthroughsIn(text: string, isCompatible: boolean): Passthroughs {
  return MARK.test(text) ? new PassthroughSearch(text, isCompatible).read() : { ...NO_PASSTHROUGHS, around: text };
}

/**
 * Finds the stretch a character of a text is in.
 *
 * @param ranges - The stretches, from left to right.
 * @param at - The index of the character.
 * @returns The index of the stretch, or -1 for a character outside of all.
 */
export function rangeAt(ranges: readonly Range[], at: number): number {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle][1] <= at) low = middle + 1;
    else high = middle;
  }
  return at >= (ranges[low]?.[0] ?? Infinity) ? low : -1;
}
