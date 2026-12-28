/**
 * @file The one place that says whether the renderer accepts a value, and what it does otherwise.
 *
 * It judges what the renderer would hold after loading the theme, not the text in the file: `'333333'`,
 * `#333` and `333333` are one colour, and `0.5in` is a number. The reading is that of the print preview,
 * so the two cannot disagree about it.
 *
 * It never calls a value wrong that the renderer accepts. Where that is not known, it does not judge.
 */

import { parseThemeDocument } from '../print-appearance/parse-theme';
import { createExpansionBudget, referencedValues, resolveThemeValues } from '../print-appearance/resolve-values';
import { colourRefusedAtLoad, numberValue, rubySpelling } from '../print-appearance/units';
import type { InvalidOutcome, LengthUnit, SettingFact, SettingFamily, ValueForm, WrongShape } from './setting-fact';

/** What the renderer makes of a value. */
export type Judgement =
  | { readonly state: 'accepted' }
  /** Made with a `$name` or arithmetic. The result is there when it is known, and then it is accepted. */
  | { readonly state: 'calculated'; readonly result?: unknown }
  | ({
      readonly state: 'not-accepted';
      /** The setting it uses, when that is set only further down in the file. */
      readonly setLater?: string;
    } & InvalidOutcome)
  /** Not known what the setting accepts, or not a single value. */
  | { readonly state: 'not-judged' };

/** What helps to judge a value, where the caller knows it. */
export interface JudgementContext {
  /** Every font family the theme has. Without them any name is accepted. */
  readonly fonts?: ReadonlySet<string>;
  /** The values of the theme so far, by flat key, for `$name`. */
  readonly values?: ReadonlyMap<string, unknown>;
}

/** The fonts of every PDF reader, which a theme can use without declaring them. */
export const BUILT_IN_FONTS: ReadonlySet<string> = new Set([
  'Courier',
  'Courier-Bold',
  'Courier-BoldOblique',
  'Courier-Oblique',
  'Helvetica',
  'Helvetica-Bold',
  'Helvetica-BoldOblique',
  'Helvetica-Oblique',
  'Symbol',
  'Times-Bold',
  'Times-BoldItalic',
  'Times-Italic',
  'Times-Roman',
  'ZapfDingbats',
]);

const ACCEPTED: Judgement = { state: 'accepted' };
const NOT_JUDGED: Judgement = { state: 'not-judged' };

/** A reference to another value of the theme. */
const REFERENCE = /\$[\da-z_-]/;
/** A colour of six digits, or of three that each count twice. A list written without quotes turns black into 0. */
const HEX = /^(?:[\da-f]{6}|[\da-f]{3}|0)$/i;
/** Digits of another number. The renderer fills them up or cuts them off, to a colour nobody meant. */
const HEX_DIGITS = /^[\da-f]+$/i;
const CHANNEL = /^\d+(?:\.\d+)?%?$/;
const ABSOLUTE_LENGTH = /^-?\d+(?:\.\d+)?(?:in|mm|cm|pt|px|pc)$/;
const RELATIVE_LENGTH = /^-?(?:\d+(?:\.\d+)?|\.\d+) *(em|rem|%|vw|vh)$/;
const FIT_CONTENT = /^fit-content(?:\(\d+(?:\.\d+)?%?\))?$/;

const isRelative = (unit: string, units: readonly LengthUnit[]): boolean => new Set<string>(units).has(unit);

/** Whether the renderer reads a value as a colour. */
function isColour(value: unknown, transparent: boolean): boolean {
  if (value === 'transparent') return transparent;
  if (!Array.isArray(value)) return HEX.test(rubySpelling(value) ?? String(value));
  if (value.length === 4) return value.every((channel) => numberValue(channel) !== undefined || CHANNEL.test(String(channel)));
  if (value.length !== 3) return false;
  return !colourRefusedAtLoad(value) && value.every((channel) => Number(channel) >= 0 && Number(channel) <= 255);
}

/** Whether a value is a length, as a number of points or in one of the relative units the setting takes. */
function isLength(value: unknown, form: Extract<ValueForm, { kind: 'length' }>): boolean {
  const points = numberValue(value);
  if (points !== undefined) return form.plain === undefined && points >= (form.min ?? -Infinity) && points <= (form.max ?? Infinity);
  const unit = typeof value === 'string' ? RELATIVE_LENGTH.exec(value)?.[1] : undefined;
  return unit !== undefined && isRelative(unit, form.units);
}

/** Whether a value is one of the words, spelled as freely as the renderer allows. */
function isWord(value: unknown, { words, anyCase = false, exactly = [] }: Extract<ValueForm, { kind: 'choice' }>): boolean {
  if (typeof value !== 'string') return false;
  const spelling = value.toLowerCase().replaceAll('-', '_');
  return words.includes(value) || (anyCase && words.some((word) => word.toLowerCase() === spelling && !exactly.includes(word)));
}

/** Whether a value is text the renderer can use. */
function isText(value: unknown, form: Extract<ValueForm, { kind: 'text' }>): boolean {
  if (form.syntax === 'fit-content') return typeof value === 'string' && FIT_CONTENT.test(value);
  if (form.quoted) return typeof value === 'string';
  return typeof value === 'string' || typeof value === 'boolean' || numberValue(value) !== undefined;
}

/** Whether a list has values that the form asks for, each of them accepted. */
function isListOf(value: readonly unknown[], form: ValueForm, context: JudgementContext): boolean {
  switch (form.kind) {
    case 'sides': {
      if (form.oneColour && value.length > 2) return isColour(value, false);
      return value.length > 0 && (form.counts?.includes(value.length) ?? true) && value.every((side) => side === null || fits(side, form.of, context));
    }
    case 'pair': {
      return value.length === 2 && value.every((part, index) => fits(part, form.of[index], context));
    }
    case 'list': {
      if (form.names === undefined) return value.every((part) => fits(part, form.of, context));
      return value.length <= form.names.length && value.every((part) => part === null || fits(part, form.of, context));
    }
    default: {
      return false;
    }
  }
}

/** Whether a loaded value is written in this way. */
function fits(value: unknown, form: ValueForm, context: JudgementContext): boolean {
  if (form.kind === 'colour') return isColour(value, form.transparent);
  if (Array.isArray(value)) return isListOf(value, form, context);
  switch (form.kind) {
    case 'length': {
      return isLength(value, form);
    }
    case 'number': {
      const number = numberValue(value);
      return number !== undefined && number >= (form.min ?? -Infinity) && number <= (form.max ?? Infinity);
    }
    case 'choice': {
      return isWord(value, form);
    }
    case 'font': {
      return typeof value === 'string' && value !== '' && (context.fonts === undefined || context.fonts.has(value) || BUILT_IN_FONTS.has(value));
    }
    case 'flag': {
      return typeof value === 'boolean';
    }
    case 'image': {
      return typeof value === 'string';
    }
    case 'text': {
      return isText(value, form);
    }
    case 'sides': {
      return fits(value, form.of, context);
    }
    default: {
      return false;
    }
  }
}

/** Whether the renderer draws a list of colours, although none of them may be the one that was meant. */
function drawsColours(value: unknown, forms: readonly ValueForm[]): boolean {
  const sides = forms.find((form) => form.kind === 'sides');
  if (!Array.isArray(value) || sides?.of.kind !== 'colour') return false;
  // It takes three as the shares of red, green and blue, and stops when they are no numbers.
  if (sides.oneColour && value.length === 3) return false;
  return value.every((part) => part === null || isColour(part, true) || HEX_DIGITS.test(rubySpelling(part) ?? String(part)));
}

/** In which way a value is wrong that is no text. */
function shapeOf(value: unknown): WrongShape | undefined {
  if (Array.isArray(value)) return (['empty-list', 'list-of-one'] as const)[value.length] ?? 'list';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return numberValue(value) === undefined ? undefined : 'number';
}

const takesColours = (form: ValueForm): boolean => form.kind === 'colour' || (form.kind === 'sides' && takesColours(form.of));

/** Whether a wrong value stops the export by what it is, whatever a wrong word does. */
function isStoppedAt(value: unknown, { stopsAt = [], forms }: SettingFact): boolean {
  const shape = shapeOf(value);
  // Of two values that belong together, the first one decides, and it can be a wrong word too.
  if (shape === undefined || (Array.isArray(value) && typeof value[0] === 'string' && forms.some(({ kind }) => kind === 'pair'))) return false;
  return stopsAt.includes(shape) || (shape === 'list-of-one' && stopsAt.includes('list'));
}

/** What the renderer does with a wrong value that does not stop it by what it is. */
function outcomeOf(value: unknown, fact: SettingFact): InvalidOutcome {
  const isUnset = value === false && fact.contributedBy === undefined && !fact.forms.some((form) => takesColours(form));
  if (isUnset && fact.onInvalid.outcome !== 'ignored') return { outcome: 'ignored' };
  if (!Array.isArray(value) || value.length === 0) return fact.onInvalid;
  // Texts in a list are put together there.
  if (fact.key.includes('.content-') && value.every((part) => typeof part === 'string')) return { outcome: 'misrendered' };
  // A page gets a size from any list of numbers.
  return fact.key === 'page.size' && value.every((part) => numberValue(part) !== undefined) ? { outcome: 'misrendered' } : fact.onInvalid;
}

/** The key under which a single value is loaded. Its ending decides how the loader reads it. */
function loadingKey(fact: SettingFact): string {
  return fact.key.endsWith('color') ? 'x_color' : (fact.key.endsWith('content') ? 'x_content' : 'x_value');
}

const texts = (value: unknown): readonly string[] => (Array.isArray(value) ? value.flatMap((part) => texts(part)) : (typeof value === 'string' ? [value] : []));

/** A value with its arithmetic and its references worked out, as far as they are known. */
function calculate(fact: SettingFact, value: unknown, values: ReadonlyMap<string, unknown> | undefined): { readonly result: unknown; readonly known: boolean; readonly refused: boolean } {
  // The name is one no theme has, so that the setting cannot refer to itself.
  const key = `\u0000_${loadingKey(fact)}`;
  const resolved = resolveThemeValues([{ key, value, math: !fact.key.endsWith('color') }], values && referencedValues(value, values), createExpansionBudget());
  const known = values !== undefined || !texts(value).some((text) => REFERENCE.test(text));
  return { result: resolved.values.get(key), known: known && resolved.oversized.length === 0, refused: resolved.refusedNegation !== undefined };
}

/**
 * Judge the value of a setting.
 *
 * @param fact - The setting.
 * @param value - The value as the theme's YAML gives it, before references and arithmetic.
 * @param context - The fonts and values of the theme, where they are known.
 * @returns Whether the renderer accepts it, and what it does otherwise.
 */
export function judgeValue(fact: SettingFact, value: unknown, context: JudgementContext = {}): Judgement {
  const empty: Judgement = fact.onEmpty === undefined ? ACCEPTED : { state: 'not-accepted', ...fact.onEmpty };
  if (value === null) return empty;
  if (value === undefined) return ACCEPTED;
  if (fact.forms.some(({ kind }) => kind === 'unknown' || kind === 'map')) return NOT_JUDGED;
  // A text setting prints what a reference gives, and prints the reference itself when there is no such value.
  if (fact.key.endsWith('content') && !Array.isArray(value)) return ACCEPTED;

  const written = texts(value);
  const { result, known, refused } = calculate(fact, value, context.values);
  const calculated = written.some((text) => REFERENCE.test(text)) || (written.length > 0 && isArithmetic(value, result));
  if (refused) return { state: 'not-accepted', outcome: 'fails' };
  if (!known) return { state: 'calculated' };
  if (result === null && empty !== ACCEPTED) return empty;
  if (result === null || result === undefined || fact.forms.some((form) => fits(result, form, context))) return calculated ? { state: 'calculated', result } : ACCEPTED;
  if (isStoppedAt(result, fact)) return { state: 'not-accepted', outcome: 'fails' };
  const text = rubySpelling(result) ?? result;
  if (fact.forms.some((form) => takesColours(form)) && typeof text === 'string' && HEX_DIGITS.test(text)) {
    return { state: 'not-accepted', outcome: 'misrendered', uses: text.slice(0, 6).padStart(6, '0').toUpperCase() };
  }
  if (drawsColours(result, fact.forms)) return { state: 'not-accepted', outcome: 'misrendered' };
  const plain = numberValue(result) === undefined ? undefined : fact.forms.flatMap((form) => (form.kind === 'length' ? form.plain ?? [] : [])).at(0);
  return { state: 'not-accepted', ...(plain ?? outcomeOf(result, fact)) };
}

/** Whether a number was worked out from more than one length, such as `0.5in`. */
function isArithmetic(value: unknown, result: unknown): boolean {
  if (Array.isArray(value)) return Array.isArray(result) && value.some((part, index) => isArithmetic(part, result[index]));
  return typeof value === 'string' && typeof result !== 'string' && !ABSOLUTE_LENGTH.test(value);
}

/**
 * Judge the value of a setting from its text. For the tests that hold {@link judgeValue} against the renderer;
 * the application has the values already read.
 *
 * @param fact - The setting.
 * @param written - What stands after the colon.
 * @param context - The fonts and values of the theme, where they are known.
 * @returns Whether the renderer accepts it, and what it does otherwise.
 */
export function judgeWrittenValue(fact: SettingFact, written: string, context: JudgementContext = {}): Judgement {
  const key = loadingKey(fact);
  const parsed = parseThemeDocument(`${key}: ${written}`);
  if (!parsed.ok) return { state: 'not-accepted', outcome: 'fails' };
  const entry = parsed.theme.entries.find((candidate) => candidate.key === key);
  if (!entry) return NOT_JUDGED;
  // `#12345678` is a comment for YAML, so the setting has no value although something is written.
  if (entry.value === null && written.trimStart().startsWith('#')) return { state: 'not-accepted', outcome: 'ignored' };
  return judgeValue(fact, entry.value, context);
}

/** Why a name cannot be used. */
export type NameProblem = 'in-theme' | 'in-parent' | 'underscore' | 'hyphen' | 'characters';

/** The names a family has already. */
export interface TakenNames {
  /** Those the theme itself sets. */
  readonly theme: Iterable<string>;
  /** Those of the themes it is based on. */
  readonly parents: Iterable<string>;
}

const NAME_PATTERNS: Readonly<Record<SettingFamily['id'], RegExp>> = {
  role: /^[a-z][\da-z-]{0,63}$/i,
  admonition: /^[a-z]\w{0,63}$/i,
  font: /^[a-z][\d a-z._-]{0,63}$/i,
};

const includesName = (names: Iterable<string>, name: string): boolean => [...names].some((taken) => taken.toLowerCase() === name.toLowerCase());

/**
 * Judge a name for a role, an admonition or a font.
 *
 * @param family - What the name is for. The renderer has a rule of its own for each.
 * @param name - What the member typed.
 * @param taken - The names that exist. Two that differ only in capitals are too easy to confuse.
 * @returns Why it cannot be used, or `undefined` when it can.
 */
export function judgeName(family: SettingFamily['id'], name: string, taken?: TakenNames): NameProblem | undefined {
  if (!NAME_PATTERNS[family].test(name)) {
    const other = family === 'role' ? '_' : '-';
    const allowed = family === 'role' ? '-' : '_';
    if (family !== 'font' && name.includes(other) && NAME_PATTERNS[family].test(name.replaceAll(other, allowed))) return family === 'role' ? 'underscore' : 'hyphen';
    return 'characters';
  }
  if (!taken) return undefined;
  if (includesName(taken.theme, name)) return 'in-theme';
  return includesName(taken.parents, name) ? 'in-parent' : undefined;
}
