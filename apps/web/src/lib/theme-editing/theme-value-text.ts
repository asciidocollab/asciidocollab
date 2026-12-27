/**
 * @file How a value is written in a theme file.
 *
 * What comes in here was typed by a member or read out of a file somebody uploaded. It becomes one value
 * on one line whatever it is, so that a line break, a colon or a `#` in it can never become a setting,
 * a heading or a comment.
 */

import { readThemeSource } from '@asciidocollab/shared/theme';

/** A single value. */
export type ThemeScalar = string | number | boolean | null;
/** A value as the renderer's reader types it: a single one, or a list that may have lists in it. */
export type ThemeValue = ThemeScalar | readonly ThemeValue[];

/** Text that has nothing in it with a meaning of its own in a theme file. */
const PLAIN_TEXT = /^-?[\p{L}\p{N}$](?:[\p{L}\p{N}$ *+/%.()^_-]*[\p{L}\p{N}%)_-])?$/u;
/** Characters that cannot be seen or that end a line. */
const HIDDEN = /[\p{C}\p{Z}]/gu;
/** Half of a character, which no file can hold. */
const BROKEN = /\p{Cs}/u;

/**
 * Whether two values are the same to the renderer's reader.
 *
 * @param a - A value from the file or from a control.
 * @param b - The value to compare it with.
 * @returns Whether type, value and order are equal.
 */
export function sameValue(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Whether a text means a value, both by itself and in a list. */
function readsAs(text: string, value: ThemeScalar): boolean {
  const [definition] = readThemeSource(`x: [${text}]\n`).definitions;
  return definition !== undefined && sameValue(definition.value, [value]);
}

function doubleQuoted(text: string): string {
  const escaped = text.replaceAll(/["\\]/g, String.raw`\$&`).replaceAll(HIDDEN, (character) => {
    if (character === ' ') return character;
    const code = Number(character.codePointAt(0)).toString(16);
    return code.length > 4 ? String.raw`\U${code.padStart(8, '0')}` : String.raw`\u${code.padStart(4, '0')}`;
  });
  return `"${escaped}"`;
}

function stringText(value: string, before: string): string {
  const shown = value.replaceAll(' ', '').search(HIDDEN) === -1;
  if (!shown || before.startsWith('"')) return doubleQuoted(value);
  if (!before.startsWith("'") && PLAIN_TEXT.test(value) && readsAs(value, value)) return value;
  return `'${value.replaceAll("'", "''")}'`;
}

/**
 * Write a value.
 *
 * @param value - What to write.
 * @param before - The text it replaces, whose quotes are kept.
 * @returns The text, or `undefined` for a value that a theme file cannot hold.
 */
export function valueText(value: ThemeValue, before = ''): string | undefined {
  if (typeof value === 'string') return BROKEN.test(value) ? undefined : stringText(value, before);
  if (value === null) return '~';
  if (typeof value === 'object') {
    const parts = value.map((part) => valueText(part));
    return parts.includes(undefined) ? undefined : `[${parts.join(', ')}]`;
  }
  const text = String(value);
  return readsAs(text, value) ? text : undefined;
}

/**
 * The text of a value that moves to another place in the file, as the member wrote it where that still
 * means the same there.
 *
 * @param text - The value as written.
 * @param value - What that text means at present.
 * @returns The text for the new place, or `undefined` for a value that a theme file cannot hold.
 */
export function movedText(text: string, value: ThemeValue): string | undefined {
  return typeof value === 'object' || text === '' || !readsAs(text, value) ? valueText(value) : text;
}
