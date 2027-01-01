/** What single lines do to the attributes, for the include assembler, which follows a file line by line. */
import { INLINE_SET_RE, keptValue, substitutePathAttributes } from '../attribute-substitution';
import type { CountedValues } from './counted-values';
import { passthroughsIn, rangeAt } from '../reader/passthroughs';
import { ATTR_ENTRY_LINE_RE, SOFT_SET_SUFFIX, VALUE_CONTINUATION_RE } from './line-patterns';
import { HEADER_ATTRIBUTE } from './paragraph-scope';

/** The value of an attribute entry with the lines it goes on over. */
interface WrappedValue {
  /** The lines joined by single spaces, a soft-set mark at the end included. */
  readonly value: string;
  /** The index of the last line it takes in. */
  readonly last: number;
}

/**
 * Joins the value of an attribute entry with the lines below it that it goes on over.
 *
 * @param first - What stands of it on the line of the entry.
 * @param lines - The lines of the file.
 * @param index - The index of that line.
 * @param endsAbove - Whether a line stops the value above it.
 * @returns The whole value, and where it ends.
 */
export function wrappedValue(first: string, lines: readonly string[], index: number, endsAbove: (line: string) => boolean): WrappedValue {
  const parts: string[] = [];
  let part = first;
  let last = index;
  // Only the last part is looked at, so that a value over many lines takes no longer than its length.
  while (VALUE_CONTINUATION_RE.test(part) && last + 1 < lines.length && !endsAbove(lines[last + 1])) {
    const kept = part.replace(VALUE_CONTINUATION_RE, '').trim();
    if (kept !== '') parts.push(kept);
    last += 1;
    // The space in front of it makes a lone backslash go on too.
    part = ` ${lines[last].trim()}`;
  }
  return { value: [...parts, last === index ? part : part.slice(1)].join(' '), last };
}

/**
 * Sets or unsets one attribute. A value with `@` at its end is only for an attribute that is not set yet. The references
 * in a value are replaced at once, with what is set so far, as Asciidoctor does.
 *
 * @returns The entry that does the same, or null where the attribute stays as it is.
 */
function apply(attributes: CountedValues, written: string, value: string | null): string | null {
  const name = written.toLowerCase();
  if (value === null) {
    attributes.delete(name);
    return `:${name}!:`;
  }
  const isSoft = value.endsWith(SOFT_SET_SUFFIX);
  if (isSoft && attributes.has(name)) return null;
  const set = isSoft ? value.slice(0, -SOFT_SET_SUFFIX.length).trimEnd() : value;
  attributes.set(name, keptValue(set, substitutePathAttributes(set, attributes), attributes.characters));
  return `:${name}: ${set}`;
}

/** The assignments in the text of a line, without those that a `pass:` macro shows as they are. */
function assignmentsIn(line: string, isCompatible: boolean): RegExpExecArray[] {
  const sets = [...line.matchAll(INLINE_SET_RE)];
  if (sets.length === 0 || !line.includes('pass:')) return sets;
  const { all, replaced } = passthroughsIn(line, isCompatible);
  // What plus signs around a text mean depends on the title of the document as well, which is not known here.
  const shown = all.filter(([from]) => line[from - 1] === '[');
  return sets.filter(({ index }) => rangeAt(shown, index) === -1 || rangeAt(replaced, index) !== -1);
}

/**
 * Applies what a line sets and unsets, by an entry and by the assignments in its text (`{set:name:value}`). A value that
 * goes on over the next line is not joined here: {@link wrappedValue} does that before.
 *
 * @param line - One line of a file.
 * @param attributes - The attributes so far, which are changed.
 * @param isText - True when the line goes on with a paragraph, where only its assignments count.
 * @param isBelowHeader - True when the header of the document is over, below which one attribute can no longer be set.
 * @returns An entry for each that it set or unset, in their order, with the value as it is written.
 */
export function applyLineAttributes(line: string, attributes: CountedValues, isText = false, isBelowHeader = false): string[] {
  const changed: string[] = [];
  const change = (name: string, value: string | null): void => {
    const entry = apply(attributes, name, value);
    if (entry !== null) changed.push(entry);
  };
  const entry = isText ? null : ATTR_ENTRY_LINE_RE.exec(line);
  if (entry !== null) change(entry[1] ?? entry[3] ?? entry[4], entry[2]?.trimEnd() ?? null);
  for (const [, name, value = null] of assignmentsIn(line, attributes.has(HEADER_ATTRIBUTE))) {
    if (!isBelowHeader || name.toLowerCase() !== HEADER_ATTRIBUTE) change(name, value);
  }
  return changed;
}
