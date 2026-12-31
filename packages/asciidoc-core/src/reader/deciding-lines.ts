import type { SourceLine } from './source-line';

/** A line that includes a file, or sets or unsets attributes. */
export interface DecidingLine {
  /** Its number. */
  readonly number: number;
  /** What it includes, or null. */
  readonly target: string | null;
  /** The attributes it sets, unsets or counts, in small letters. */
  readonly sets: readonly string[];
  /** The attributes in the include, or in what is set, with the lines that belongs to. */
  readonly uses: readonly string[];
}

const INCLUDE = 'include::';

/** What the name of an attribute has none of. An entry can have it, and is read without it. */
const NOT_IN_A_NAME = /[^\p{Alphabetic}\p{N}\p{Pc}-]/gu;

/** An entry, a `{set:}` or a counter, up to the end of the name. */
const SETTING = /(?<!:):!?([\p{Alphabetic}\p{N}\p{Pc}][^:{}\n]*)/gu;

/** What stands in braces, up to the next one. */
const IN_BRACES = /\{([^{}\n]+)/g;

const NAMES = /[\p{Alphabetic}\p{N}\p{Pc}-]+/gu;

/** The names in a comparison or behind a brace, in small letters. */
export const namesIn = (text: string): string[] => text.toLowerCase().match(NAMES) ?? [];

const nameOf = ([, written]: RegExpExecArray): string => written.replaceAll(NOT_IN_A_NAME, '').toLowerCase();

const namesSetIn = (text: string): string[] => (text.includes(':') ? [...text.matchAll(SETTING)].map((match) => nameOf(match)) : []);

const namesUsedIn = (text: string): string[] => (text.includes('{') ? [...text.matchAll(IN_BRACES)].flatMap(([, inner]) => namesIn(inner)) : []);

/**
 * Tells whether a text sets or unsets one of some attributes. A condition that asks for one does not count.
 *
 * @param content - The text.
 * @param names - The attributes, in small letters.
 */
export function setsAny(content: string, names: ReadonlySet<string>): boolean {
  for (const match of content.matchAll(SETTING)) {
    if (names.has(nameOf(match))) return true;
  }
  return false;
}

/** By the lines of a file, those that decide something. Most files stay as they are from one reading to the next. */
const FOUND = new WeakMap<readonly SourceLine[], readonly DecidingLine[]>();

/** Whether the value of an entry goes on below a line: it ends with a backslash, or with a plus as in older texts. */
const goesOn = ({ text }: SourceLine): boolean => /[ \t][\\+]$/.test(text.slice(-2));

function findIn(lines: readonly SourceLine[]): readonly DecidingLine[] {
  const found: DecidingLine[] = [];
  // What the lines of one value have in braces.
  let uses: string[] = [];
  let isOpen = false;
  for (const line of lines) {
    if (!isOpen) uses = [];
    const isBelow = isOpen;
    isOpen = goesOn(line);
    const { text, number } = line;
    const at = text.indexOf(INCLUDE);
    const sets = namesSetIn(text);
    const isDeciding = at !== -1 || sets.length > 0;
    if (isDeciding || isBelow || isOpen) {
      for (const name of namesUsedIn(text)) uses.push(name);
    }
    if (isDeciding) found.push({ number, target: at === -1 ? null : text.slice(at + INCLUDE.length).split('[', 1)[0], sets, uses });
  }
  return found;
}

/**
 * Finds the lines that include a file, or set or unset attributes.
 *
 * @param lines - All lines of a file.
 * @returns Those lines, in order. What only looks like one is among them.
 */
export function decidingLinesOf(lines: readonly SourceLine[]): readonly DecidingLine[] {
  const known = FOUND.get(lines) ?? findIn(lines);
  FOUND.set(lines, known);
  return known;
}

/**
 * Adds to some attributes those their values are made of, and those of these, until there are no more.
 *
 * @param names - The attributes, to which the others are added.
 * @param lines - All lines that can set one.
 */
export function addNamesInValues(names: Set<string>, lines: Iterable<DecidingLine>): void {
  const usedBy = new Map<string, Array<readonly string[]>>();
  for (const { sets, uses } of lines) {
    if (uses.length === 0) continue;
    for (const name of sets) {
      const known = usedBy.get(name);
      if (known === undefined) usedBy.set(name, [uses]);
      else known.push(uses);
    }
  }
  const seen = new Set<readonly string[]>();
  // Those that are added come up here as well.
  for (const name of names) {
    for (const uses of usedBy.get(name) ?? []) {
      if (seen.has(uses)) continue;
      seen.add(uses);
      for (const used of uses) names.add(used);
    }
  }
}
