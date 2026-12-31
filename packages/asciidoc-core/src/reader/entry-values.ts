import { resolveSubstitutions, type Substitution } from './substitutions';

const PASSED_VALUE = /^pass:([a-z]+(?:,[a-z-]+)*)?\[/;

/** What stands in the `pass:[]` a value is written in, and what is done to it. */
export interface PassedValue {
  /** What stands between the brackets. */
  readonly inner: string;
  /** What is done to that, in this order. */
  readonly steps: readonly Substitution[];
}

/**
 * Takes a value out of the `pass:[]` it is written in.
 *
 * @param value - The value of an entry as it is written.
 * @returns Null for a value that is written in no such macro.
 */
export function passedIn(value: string): PassedValue | null {
  const passed = value.endsWith(']') ? PASSED_VALUE.exec(value) : null;
  return passed && { inner: value.slice(passed[0].length, -1), steps: resolveSubstitutions(passed[1], [], 'inline') };
}

/**
 * What is done to the value of an entry where the entry stands, as far as that can replace references.
 *
 * @param name - The attribute, in small letters.
 * @param value - Its value as it is written.
 * @returns The steps; none for a level offset that counts on, of which only the number is read.
 */
export function stepsOfValue(name: string, value: string): readonly Substitution[] {
  if (name === 'leveloffset' && /^[+-]/.test(value)) return [];
  return passedIn(value)?.steps.filter((step) => step !== 'macros') ?? ['attributes'];
}
