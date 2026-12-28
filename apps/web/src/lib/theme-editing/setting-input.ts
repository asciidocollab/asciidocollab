/**
 * @file Between a setting and its control: what the control shows, and what is meant by what is typed.
 */
import { judgeValue, numberValue, readThemeSource, wordLabel, type EffectiveSetting, type JudgementContext, type SettingFact, type ThemeDefinition, type ValueForm } from '@asciidocollab/shared/theme';
import { notAcceptedText } from './setting-text';
import type { ThemeValue } from './theme-value-text';
import { expanded, itemsOf, partsOf, themeValueOf } from './value-parts';

/** A way of writing a value that is not a choice of words. */
export type FieldForm = Exclude<ValueForm, { /** Which way it is. */ kind: 'choice' | 'flag' }>;

/** A word that a setting accepts, or on and off. */
export interface ValueOption {
  /** The word in the file, which also names the option. */
  readonly value: string;
  /** What members read. */
  readonly label: string;
  /** What the file gets. */
  readonly written: ThemeValue;
}

/** What a control for a setting has to offer. */
export interface InputShape {
  /** The words to choose from, none when any text or number will do. */
  readonly options: readonly ValueOption[];
  /** What can be typed or picked instead. */
  readonly field?: FieldForm;
}

/**
 * Work out what a control has to offer.
 *
 * @param key - The setting, which decides what its words are called.
 * @param forms - The ways of writing its value, or a part of it.
 * @returns The words, and the first of the other ways.
 */
export function inputShape(key: string, forms: readonly ValueForm[]): InputShape {
  const options = forms.flatMap((form): readonly ValueOption[] => {
    if (form.kind === 'flag') return [{ value: 'true', label: 'On', written: true }, { value: 'false', label: 'Off', written: false }];
    return form.kind === 'choice' ? form.words.map((word) => ({ value: word, label: wordLabel(key, word), written: word })) : [];
  });
  const field = forms.find((form): form is FieldForm => form.kind !== 'choice' && form.kind !== 'flag');
  return field === undefined ? { options } : { options, field };
}

const spelling = (word: string): string => word.toLowerCase().replaceAll('-', '_');

/**
 * Find the option that a value in the file means.
 *
 * @param forms - The ways of writing the value.
 * @param options - The options of the control.
 * @param text - The value as shown.
 * @returns The option's value, or `undefined` when it is none of them.
 */
export function chosenOption(forms: readonly ValueForm[], options: readonly ValueOption[], text: string): string | undefined {
  const exact = options.find(({ value }) => value === text);
  if (exact !== undefined) return exact.value;
  const free = forms.find((form) => form.kind === 'choice' && form.anyCase === true);
  if (free?.kind !== 'choice') return undefined;
  return options.find(({ value }) => spelling(value) === spelling(text) && free.exactly?.includes(value) !== true)?.value;
}

/** Digits after the point that are enough to show: a length in inches rarely comes to a round number of points. */
const SHOWN_DIGITS = 2;

const rounded = (value: number, digits = SHOWN_DIGITS): number => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Say a value as a member would write it, with every digit it has.
 *
 * @param value - A value from the file or from a control.
 * @returns The text, empty for no value.
 */
export function textOf(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return `[${value.map((part) => textOf(part)).join(', ')}]`;
  return typeof value === 'object' ? String(numberValue(value) ?? '') : String(value);
}

/**
 * Say a value that nobody wrote like this, such as an inherited or a calculated one. Its numbers are rounded.
 *
 * @param value - One the renderer uses.
 * @returns The text, empty for no value.
 */
export function usedText(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((part) => usedText(part)).join(', ')}]`;
  const number = numberValue(value);
  return textOf(number === undefined ? value : rounded(number));
}

/** Text without the meaning that a file would give to some of its characters. */
const isPlainText = (forms: readonly ValueForm[]): boolean => forms.every(({ kind }) => kind === 'text' || kind === 'image');

/** What a control shows for a setting, or for one part of it. */
export interface ShownValue {
  /** The text of the file, or that of the value in use when the file has none. */
  readonly text: string;
  /** The value in the PDF. */
  readonly value: unknown;
  /** Whether the text is a calculation. */
  readonly calculated: boolean;
  /** For one part of several, what stands there in the file, or what is used when the file has none. */
  readonly written?: ThemeValue;
}

/** The text of the file for a value, without the quotes of a single one. */
function writtenText({ definition, value }: EffectiveSetting): string {
  return definition === undefined ? usedText(value) : definitionText(definition);
}

/**
 * The text of a value in the file, without the quotes of a single one.
 *
 * @param definition - Where the file sets it.
 * @returns What a control shows for it.
 */
export function definitionText({ value, text }: Pick<ThemeDefinition, 'value' | 'text'>): string {
  return typeof value === 'string' ? value : text.trim();
}

/**
 * What the file says at a moment, for a change that must not replace anything newer.
 *
 * @param setting - The setting as the member sees it.
 * @param part - Which of its values is changed, if not all.
 * @returns The text of the file, or `undefined` for a setting it does not have.
 */
export function seenText(setting: EffectiveSetting, part?: number): string | undefined {
  if (setting.definition === undefined) return undefined;
  return part === undefined ? definitionText(setting.definition) : shownParts(setting)[part]?.text;
}

/**
 * Read off a setting which text and value stand in its control.
 *
 * @param setting - One setting of the edited theme.
 * @returns The words of the file, or those of an inherited value.
 */
export function shownValue(setting: EffectiveSetting): ShownValue {
  return { text: writtenText(setting), value: setting.value, calculated: setting.judgement?.state === 'calculated' };
}

/**
 * What a control shows for each part of a setting, whichever way the file writes them.
 *
 * @param setting - A setting with several parts.
 * @returns One value for each part, or none when the value has no parts, such as a word.
 */
export function shownParts(setting: EffectiveSetting): readonly ShownValue[] {
  const parts = partsOf(setting.fact);
  if (parts === undefined) return [];
  const { names, of } = parts;
  const calculated = setting.judgement?.state === 'calculated';
  const itemsIn = (value: unknown): readonly ThemeValue[] => {
    const known = themeValueOf(value);
    return known === undefined ? [] : itemsOf(known, parts);
  };
  const used = itemsIn(setting.value);
  const inFile = setting.definition === undefined ? used : itemsIn(setting.definition.value);
  const isFilledUp = setting.fact.forms.some(({ kind }) => kind === 'list') && Array.isArray(setting.definition?.value);
  // A quotation mark that the list leaves out is the one that the PDF has there.
  const written = isFilledUp ? names.map((_, index) => inFile[index] ?? used[index]) : inFile;
  // Only the values of a border or a margin are repeated for the parts that a list leaves out.
  if (of === undefined && written.length !== names.length) return names.map(() => ({ text: '', value: undefined, calculated: false }));
  const texts = expanded(written, names.length);
  const values = expanded(used, names.length);
  const say = setting.definition === undefined ? usedText : textOf;
  return names.map((_, index) => ({ text: say(texts[index]), value: values[index], calculated, written: texts[index] }));
}

/**
 * What is known about one part of a setting, to judge its value by itself.
 *
 * @param fact - The setting.
 * @param form - How the part is written.
 * @returns The facts, with what a wrong value does in a list.
 */
export function factOfPart(fact: SettingFact, form: ValueForm): SettingFact {
  return { ...fact, forms: [form], ...(fact.stopsAt?.includes('list') ? { onInvalid: { outcome: 'fails' } } : {}) };
}

/**
 * Find out which parts are to blame when a value with several parts is not accepted.
 *
 * @param fact - The setting.
 * @param forms - How each part is written.
 * @param shown - What stands in each part.
 * @returns Whether each part is wrong. When none is by itself, the value is wrong as a whole, and so is every part.
 */
export function wrongParts(fact: SettingFact, forms: readonly ValueForm[], shown: readonly ShownValue[]): readonly boolean[] {
  const wrong = shown.map(({ written, value }, index) => {
    const partFact = factOfPart(fact, forms[index]);
    // Read from the file a colour can still have digits missing, and only the value in use is worked out.
    return [written, value].some((part) => judgeValue(partFact, part).state === 'not-accepted');
  });
  return wrong.includes(true) ? wrong : wrong.map(() => true);
}

const COLOUR = /^#?([\da-f]{6}|[\da-f]{3})$/i;
const QUOTED = /^(["'])(.*)\1$/;

/** What a text means in a theme file, or the text itself where that is no single value. */
function readText(text: string): ThemeValue {
  const { definitions, problem } = readThemeSource(`x: ${text}\n`);
  const [definition] = definitions;
  const isValue = problem === undefined && definitions.length === 1 && definition.path.length === 1;
  return (isValue ? themeValueOf(definition.value) : undefined) ?? text;
}

/** A number as people write it. In a theme file a comma means nothing in a number, and a 0 in front another way to count. */
const asDecimal = (text: string): string => text.replace(/^([+-]?\d*),(\d+\s*[a-z%]*)$/i, '$1.$2').replace(/^([+-]?)0+(?=\d)/, '$1');

/** A comma that can stand before the decimals as well as between thousands, as in `1,000`. */
const HAS_UNCLEAR_COMMA = /^[+-]?[1-9]\d{0,2},\d{3}(?!\d)/;

/**
 * Work out which value is meant by what a member typed.
 *
 * @param forms - The ways of writing the value.
 * @param text - What was typed.
 * @returns The value for the file, or `undefined` for an empty field where only text can be empty.
 */
export function typedValue(forms: readonly ValueForm[], text: string): ThemeValue | undefined {
  if (isPlainText(forms)) return text;
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const colour = forms.find((form) => form.kind === 'colour');
  if (colour !== undefined) {
    const bare = QUOTED.exec(trimmed)?.[2] ?? trimmed;
    if (colour.transparent && /^none$/i.test(bare)) return 'transparent';
    const digits = COLOUR.exec(bare)?.[1];
    if (digits !== undefined) return digits;
  }
  if (!forms.some(({ kind }) => kind === 'length' || kind === 'number')) return readText(trimmed);
  // It stays a text, which is no number, so that the member is asked for another one.
  return HAS_UNCLEAR_COMMA.test(trimmed) ? trimmed : readText(asDecimal(trimmed));
}

/**
 * Why a value that a member chose or typed cannot be used.
 *
 * @param fact - The setting.
 * @param value - The value for the file.
 * @param context - The fonts and values of the theme.
 * @returns The sentences to show, or `undefined` for a value that can be used.
 */
export function inputProblem(fact: SettingFact, value: ThemeValue, context: JudgementContext): string | undefined {
  const judgement = judgeValue(fact, value, context);
  return judgement.state === 'not-accepted' ? notAcceptedText(fact, textOf(value), judgement) : undefined;
}

const AMOUNT = /^(-?(?:\d+(?:\.\d+)?|\.\d+))\s*([a-z%]*)$/i;
/** How far one step goes, by unit. What is not named here goes by 1. */
const STEPS: ReadonlyMap<string, number> = new Map([['', 0.5], ['pt', 0.5], ['in', 0.1], ['cm', 0.1], ['em', 0.1], ['rem', 0.1], ['pc', 0.1]]);
/** More digits than these are an error of calculation. */
const MOST_DIGITS = 10;
/** A step of a plain number, such as a line height. */
const NUMBER_STEP = 0.05;

/** A number with the unit after it. */
export interface Amount {
  /** How many. */
  readonly number: number;
  /** Of what, empty when nothing follows the number. */
  readonly unit: string;
}

/**
 * Read a number with or without a unit.
 *
 * @param text - Such as `0.5in`. Nothing counts as 0.
 * @returns The two, or `undefined` for any other text.
 */
export function amountOf(text: string): Amount | undefined {
  if (text.trim() === '') return { number: 0, unit: '' };
  const match = AMOUNT.exec(text.trim());
  return match === null ? undefined : { number: Number(match[1]), unit: match[2] };
}

/**
 * Take a value some steps further, in the unit it has. It stops at 0, since few settings take less, and
 * goes on below only from a value that is there already.
 *
 * @param text - The value, such as `0.5in`.
 * @param by - How many steps, below 0 for smaller.
 * @param form - What kind of number it is.
 * @returns The new text, or `undefined` for a text that is no number.
 */
export function steppedText(text: string, by: number, form: ValueForm): string | undefined {
  const amount = amountOf(text);
  if (amount === undefined) return undefined;
  const size = form.kind === 'number' ? (form.whole ? 1 : NUMBER_STEP) : (STEPS.get(amount.unit.toLowerCase()) ?? 1);
  // A value written more precisely, such as 0.125in, stays as precise.
  const digits = Math.min(/\.(\d+)/.exec(text)?.[1].length ?? 0, MOST_DIGITS);
  const next = rounded(amount.number + by * size, Math.max(SHOWN_DIGITS, digits));
  return `${amount.number >= 0 ? Math.max(0, next) : next}${amount.unit}`;
}
