/**
 * @file Values that have several parts, such as the four margins of a page.
 */
import { numberValue, type SettingFact, type ValueForm } from '@asciidocollab/shared/theme';
import type { ThemeValue } from './theme-value-text';

const RECT_PARTS = 4;

/** The parts of a value that has several. */
export interface ValueParts {
  /** What each part is for, such as `top`. */
  readonly names: readonly string[];
  /** How each part is written, when that is the same for all. */
  readonly of?: ValueForm;
}

/**
 * Find out which parts the value of a setting has.
 *
 * @param fact - The setting.
 * @returns Their names, or `undefined` for a setting with a single value.
 */
export function partsOf({ forms }: SettingFact): ValueParts | undefined {
  for (const form of forms) {
    if (form.kind === 'sides') return { names: form.order, of: form.of };
    if (form.kind === 'pair' || (form.kind === 'list' && form.names !== undefined)) return { names: form.names ?? [] };
  }
  return undefined;
}

/**
 * Repeat the values of a short list for the parts it leaves out, as the renderer does.
 *
 * @param items - The values there are.
 * @param length - How many parts there have to be.
 * @returns One value for each part.
 */
export function expanded<Item>(items: readonly Item[], length: number): readonly Item[] {
  if (items.length >= length) return items;
  const [first, second = first, third = first] = items;
  return length === RECT_PARTS ? [first, second, third, second] : [first, second];
}

/**
 * Take a value apart. The renderer takes a colour list for the lines of a table as one colour unless it
 * has two values, and one for the border always as one colour for each side.
 *
 * @param value - A single value or a list.
 * @param parts - The parts of the setting.
 * @returns One item for each value in it.
 */
export function itemsOf(value: ThemeValue, { names, of }: ValueParts): readonly ThemeValue[] {
  if (typeof value !== 'object' || value === null) return [value];
  return of?.kind === 'colour' && names.length === 2 && value.length !== 2 ? [value] : value;
}

/**
 * What stands for a part that nothing sets.
 *
 * @param of - How the part is written.
 * @returns A value that draws nothing.
 */
export const nothingFor = (of: ValueForm | undefined): ThemeValue => (of?.kind === 'length' || of?.kind === 'number' ? 0 : null);

/**
 * Take something read from a theme as a value that a file can say on one line.
 *
 * @param value - Anything. A number such as `10.0` comes with its spelling, which is left out.
 * @returns The single value, or the list of such values, or `undefined` for anything else.
 */
export function themeValueOf(value: unknown): ThemeValue | undefined {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (!Array.isArray(value)) return numberValue(value);
  const parts = value.map((part) => themeValueOf(part)).filter((part) => part !== undefined);
  return parts.length === value.length ? parts : undefined;
}
