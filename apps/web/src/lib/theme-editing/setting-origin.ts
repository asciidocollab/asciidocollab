/**
 * @file Where the value of a setting comes from, and what else has a say in it, in words for members.
 */
import type { EffectiveSetting, SettingOrigin, SettingValue, ThemeValueOrigin } from '@asciidocollab/shared/theme';
import { chosenOption, inputShape, usedText } from './setting-input';
import { settingTitle } from './setting-text';

/** The settings of a theme by dotted name. */
export type Settings = ReadonlyMap<string, EffectiveSetting>;

/**
 * How a value came to be: set by the open theme (`own`), to what it would be anyway (`equal`) or without
 * effect (`unused`); taken from a theme it extends (`parent`) or from another setting (`follows`); or
 * `unset`, when nothing but the renderer decides.
 */
export type OriginKind = 'own' | 'equal' | 'unused' | 'parent' | 'follows' | 'unset' | 'unknown';

/** Where a value comes from, as a row shows it. */
export interface OriginText {
  /** Decides the icon. */
  readonly kind: OriginKind;
  /** What the icon says. */
  readonly text: string;
}

const lowerFirst = (text: string): string => (/^[A-Z]{2}/.test(text) ? text : text.charAt(0).toLowerCase() + text.slice(1));

/**
 * What to call a theme in the middle of a sentence.
 *
 * @param theme - A theme of the chain.
 * @returns Such as "the default theme" or "house-theme.yml".
 */
export function themeText({ kind, name, path }: ThemeValueOrigin['theme']): string {
  return kind === 'bundled' ? `the ${name} theme` : ((path ?? name).split('/').at(-1) ?? name);
}

/** What to call a setting beside another one: only that in which they differ. */
function settingBeside(key: string, { fact }: EffectiveSetting, settings: Settings): string {
  const other = settings.get(key);
  if (other === undefined) return key;
  if (other.fact.group !== fact.group) return settingTitle(other);
  if (other.fact.label === fact.label && other.fact.part !== undefined) return lowerFirst(other.fact.side === fact.side ? other.fact.part : `${other.fact.part}, ${other.fact.side}`);
  return lowerFirst(other.fact.part === fact.part ? other.fact.label : settingTitle(other));
}

/**
 * What a value comes from, to follow "the value of".
 *
 * @param setting - The setting that has the value.
 * @param origin - Its origin, or that of the value it would have without the open theme.
 * @param settings - All settings, for their names.
 * @returns A theme or another setting, or undefined when it is neither.
 */
export function sourceText(setting: EffectiveSetting, origin: SettingOrigin | undefined, settings: Settings): string | undefined {
  if (origin === undefined || 'renderer' in origin) return undefined;
  return 'theme' in origin ? themeText(origin.theme) : `“${settingBeside(origin.follows, setting, settings)}”`;
}

/**
 * Whether the open theme writes a setting, with or without effect.
 *
 * @param setting - What is known about it in this theme.
 * @returns Whether it is in the file.
 */
export function isWritten({ state, ineffective }: EffectiveSetting): boolean {
  return state === 'defined' || ineffective.length > 0;
}

/**
 * Say where the value of a setting comes from.
 *
 * @param setting - What is known about it in this theme.
 * @param settings - All settings, for their names.
 * @returns The kind of origin, and the words for it.
 */
export function originText(setting: EffectiveSetting, settings: Settings): OriginText {
  const { state, inherited, equalsInherited, origin } = setting;
  // Without a theme it extends, the renderer uses nothing of this one.
  if (isWritten(setting) && (state !== 'defined' || inherited === undefined)) return { kind: 'unused', text: 'Set in this theme, but not used' };
  if (state === 'unknown') return { kind: 'unknown', text: 'Unknown, because a theme this one is based on cannot be used' };
  if (state === 'defined') {
    const source = equalsInherited === true ? sourceText(setting, inherited?.origin, settings) : undefined;
    return source === undefined ? { kind: 'own', text: 'Set in this theme' } : { kind: 'equal', text: `Set in this theme, to the same value as ${source}` };
  }
  const source = sourceText(setting, origin, settings);
  if (source === undefined) return { kind: 'unset', text: 'Not set by any theme' };
  return origin !== undefined && 'follows' in origin ? { kind: 'follows', text: `Same as ${source}` } : { kind: 'parent', text: `From ${source}` };
}

/**
 * Say a value as its control shows it.
 *
 * @param key - The dotted name of the setting.
 * @param setting - What is known about it in this theme.
 * @param value - The value, or none.
 * @returns Such as "Centre", "None" or "12 pt".
 */
export function valueLabel(key: string, { fact }: EffectiveSetting, value: SettingValue['value']): string {
  if (value === null && fact.key.startsWith('role.')) return `the ${lowerFirst(fact.label)} of the text around it`;
  const text = usedText(value);
  if (text === '') return 'Not set';
  if (text === 'transparent') return 'None';
  const { options, field } = inputShape(key, fact.forms);
  const chosen = chosenOption(fact.forms, options, text);
  const label = options.find((option) => option.value === chosen)?.label;
  return label ?? (field?.kind === 'length' && /^-?[\d.]+$/.test(text) ? `${text} pt` : text);
}

/** The most settings that are named one by one. */
const NAMED = 3;

function namesText(names: readonly string[]): string {
  const shown = names.length > NAMED + 1 ? [...names.slice(0, NAMED), `${names.length - NAMED} more`] : names;
  const text = shown.length === 1 ? shown[0] : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const flat = (key: string): string => key.replaceAll(/[.-]/g, '_');

/**
 * Say what a change of a setting will not reach: more specific settings with a value of their own, what
 * other themes have already calculated from it, and exports for which the project decides.
 *
 * @param setting - What is known about it in this theme.
 * @param settings - All settings.
 * @returns One sentence or more for each, none when the setting decides everything.
 */
export function limitTexts(setting: EffectiveSetting, settings: Settings): readonly string[] {
  const { overriddenBy, calculatedByParents, usedBy, definition, fact } = setting;
  const follows = new Set(usedBy.map(({ key }) => key));
  // The renderer calculates from the top down, with the value there is at that point.
  const above = new Set(usedBy.flatMap(({ key, keyFrom }) => (definition !== undefined && keyFrom < definition.keyFrom ? [key] : [])));
  const always = new Set<string>();
  const forPress = new Set<string>();
  const texts: string[] = [];
  if (setting.state === 'defined' && definition?.value === null) {
    texts.push(fact.key.startsWith('role.') ? `This has ${valueLabel(fact.key, setting, null)}, also in code and links.` : 'This has no value here, as if no theme set it.');
  }
  for (const winner of overriddenBy) {
    if ('option' in winner) texts.push(`This project’s PDF options set the ${lowerFirst(fact.label)} to ${valueLabel(fact.key, setting, winner.value === '' ? true : winner.value)}, so its exports use that. The sample does not show it.`);
    else if (!follows.has(flat(winner.key))) (winner.when === 'prepress' ? forPress : always).add(winner.key);
  }
  const early = new Set<string>();
  // Only then, as this is asked for every row after every change, and there are hundreds of both.
  if (calculatedByParents.length > 0 || above.size > 0) {
    const calculated = new Set(calculatedByParents);
    for (const key of settings.keys()) {
      const name = flat(key);
      if (calculated.has(name)) always.add(key);
      if (above.has(name)) early.add(key);
    }
  }
  const isHere = (key: string) => settings.get(key)?.state === 'defined';
  const isNear = (key: string) => settings.get(key)?.fact.group === fact.group;
  const named = (keys: ReadonlySet<string>) => {
    // What the same part of the page does matters most, and what this theme does itself. For a setting that
    // it does not set, the rest is no news.
    const near = [...keys].filter((key) => (setting.state === 'defined' ? isNear(key) || isHere(key) : isNear(key) && isHere(key)));
    return (near.length > 0 || setting.state !== 'defined' ? near : [...keys]).map((key) => settingBeside(key, setting, settings));
  };
  const [own, press, sooner] = [named(always), named(forPress), named(early)];
  if (own.length > 0) texts.push(`${namesText(own)} ${own.length === 1 ? 'has its own value' : 'have their own values'} and will not change.`);
  if (sooner.length > 0) texts.push(`${namesText(sooner)} ${sooner.length === 1 ? 'is' : 'are'} calculated further up in the file and will not change.`);
  if (press.length > 0) texts.push(`${namesText(press)} ${press.length === 1 ? 'is' : 'are'} used instead in a PDF for a printing press.`);
  return texts;
}
