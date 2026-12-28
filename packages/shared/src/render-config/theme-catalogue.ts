/**
 * @file The one place that says which settings a PDF theme has: the generated facts, joined with their
 * plain names and descriptions, and the lookup that finds them however an author wrote them.
 *
 * Asciidoctor-PDF flattens a theme to underscore-joined keys before it reads anything, so
 * `heading: {h1: {font-size: 24}}`, `heading: {h1-font-size: 24}` and `heading_h1_font_size: 24` are the
 * SAME setting to it. An editor that compared keys literally would mark two of those three as unknown.
 */

import type { PdfExtensionCatalogueEntry } from '@asciidocollab/asciidoc-core';
import type { GeneratedSettingFact, InvalidOutcome, SettingFact, ValueForm } from './setting-fact';
import { describeSetting } from './theme-descriptions';
import { GENERATED_SETTING_FACTS } from './theme-facts.generated';
import { COMMON_SETTINGS, nameSetting, orderWords, SETTING_GROUPS } from './theme-labels';
import { DEPRECATED_THEME_CATEGORIES } from '../print-appearance/deprecated-keys.generated';

/**
 * Reduce a theme key to the form it is looked up by: lowercase, with every nesting dot and every hyphen
 * turned into an underscore. The length stays the same, so positions in the result fit the original.
 *
 * @param key - A key in any of the forms an author may write, dotted or already flat.
 * @returns The canonical flat key.
 */
export function canonicalThemeKey(key: string): string {
  return key.toLowerCase().replaceAll(/[.-]/g, '_');
}

/** The markers of a list with bullets that the renderer has a setting for. */
const MARKER_TYPES = ['disc', 'circle', 'square', 'checked', 'unchecked'];
const MARKER_TYPE = '<type>';

/** One fact for each marker: their names look chosen by the author, but the renderer knows only these. */
function expandMarkers(fact: GeneratedSettingFact): readonly GeneratedSettingFact[] {
  if (!fact.key.includes(MARKER_TYPE)) return [fact];
  return MARKER_TYPES.map((type) => ({ ...fact, key: fact.key.replace(MARKER_TYPE, type) }));
}

/** What a wrong value does for most settings, by the main way their value is written. */
function usualOutcome(forms: readonly ValueForm[]): InvalidOutcome {
  const main = forms.find(({ kind }) => kind !== 'choice') ?? forms[0];
  return { outcome: ['choice', 'flag', 'text', 'image', 'map', 'unknown'].includes(main.kind) ? 'ignored' : 'fails' };
}

/** A form with its words in the order they are shown in. */
function withOrderedWords(form: ValueForm): ValueForm {
  if (form.kind === 'choice') return { ...form, words: orderWords(form.words) };
  return form.kind === 'sides' ? { ...form, of: withOrderedWords(form.of) } : form;
}

/** What to add to a description when the setting has no effect of its own. */
const EFFECT_NOTES = {
  calculations: ' Only other settings that calculate with it use it.',
  none: ' The PDF does not use it.',
} as const;

const position = (names: readonly string[] | undefined, name: string | undefined): number => (name === undefined ? -1 : (names ?? []).indexOf(name));

/** Every setting of the renderer itself, in the order of display. */
const RENDERER_FACTS: readonly SettingFact[] = GENERATED_SETTING_FACTS.flatMap((fact) => expandMarkers(fact))
  .map((fact) => {
    const { order, ...name } = nameSetting(fact.key);
    const group = SETTING_GROUPS.findIndex(({ id }) => id === name.group);
    const { parts, sides } = SETTING_GROUPS[group];
    return {
      rank: [group, position(parts, name.part), position(sides, name.side), ...order],
      fact: {
        ...fact,
        ...name,
        forms: fact.forms.map((form) => withOrderedWords(form)),
        description: describeSetting(fact.key) + (fact.effect ? EFFECT_NOTES[fact.effect] : ''),
        common: COMMON_SETTINGS.has(fact.key),
        onInvalid: fact.onInvalid ?? usualOutcome(fact.forms),
      },
    };
  })
  .toSorted((a, b) => {
    const differs = a.rank.findIndex((rank, index) => rank !== b.rank[index]);
    return differs === -1 ? 0 : a.rank[differs] - b.rank[differs];
  })
  .map(({ fact }) => fact);

/**
 * Every setting a theme can have, in the order of display.
 *
 * @param contributed - Settings of the project's enabled extensions, from {@link extensionThemeSettings}.
 *   One that names a setting of the renderer replaces it.
 * @returns The settings, each once.
 */
export function themeSettingFacts(contributed: readonly SettingFact[] = []): readonly SettingFact[] {
  if (contributed.length === 0) return RENDERER_FACTS;
  const replaced = indexOf(contributed);
  return [...RENDERER_FACTS.filter(({ key }) => !replaced.has(canonicalThemeKey(key))), ...contributed];
}

const INDEXES = new WeakMap<readonly SettingFact[], ReadonlyMap<string, SettingFact>>();

/** The settings by canonical key, older names included. Kept for as long as the list itself. */
function indexOf(facts: readonly SettingFact[]): ReadonlyMap<string, SettingFact> {
  const known = INDEXES.get(facts);
  if (known) return known;
  const index = new Map(facts.flatMap((fact) => [...(fact.sameAs ?? []), fact.key].map((key): [string, SettingFact] => [canonicalThemeKey(key), fact])));
  INDEXES.set(facts, index);
  return index;
}

/** A setting of a family: what comes before the chosen name, and what comes after it. */
interface FamilyMember {
  readonly before: string;
  readonly after: string;
  readonly fact: SettingFact;
}

/** The settings with a chosen name in them, the longest ending first, so that the whole property is found. */
const FAMILY_MEMBERS: readonly FamilyMember[] = RENDERER_FACTS.filter(({ key }) => key.includes('<name>'))
  .flatMap((fact) => {
    const [before, after] = canonicalThemeKey(fact.key).split('<name>');
    // The loader renames the alignment of a role, and of nothing else that has a chosen name.
    return after === '_text_align' ? [{ before, after, fact }, { before, after: '_align', fact }] : [{ before, after, fact }];
  })
  .toSorted((a, b) => b.after.length - a.after.length);

/** A setting that was looked up. */
export interface FoundSetting {
  /** The setting; that of a family has a `<name>` in its key. */
  readonly fact: SettingFact;
  /** The name the author chose, as written, for a setting of a role, an admonition or a font. */
  readonly family?: string;
}

/** The categories the loader renames, which it does only for a block of their own. */
function withCurrentCategory(key: string): string {
  const dot = key.indexOf('.');
  const category = dot === -1 ? '' : key.slice(0, dot).replaceAll('-', '_');
  return Object.hasOwn(DEPRECATED_THEME_CATEGORIES, category) ? DEPRECATED_THEME_CATEGORIES[category] + key.slice(dot) : key;
}

/**
 * Find a setting by its name, in any spelling or by an older name.
 *
 * @param key - The key as written, with a dot between nested names.
 * @param facts - The settings of enabled extensions, or everything from {@link themeSettingFacts}.
 * @returns The setting and the name the author chose in it, or `undefined` when there is none.
 */
export function findSetting(key: string, facts: readonly SettingFact[] = RENDERER_FACTS): FoundSetting | undefined {
  const current = withCurrentCategory(key);
  const canonical = canonicalThemeKey(current);
  const fact = indexOf(facts).get(canonical) ?? indexOf(RENDERER_FACTS).get(canonical);
  if (fact) return fact.key.includes('<name>') ? undefined : { fact };

  const member = FAMILY_MEMBERS.find(
    ({ before, after }) => canonical.length > before.length + after.length && canonical.startsWith(before) && canonical.endsWith(after),
  );
  if (member) return { fact: member.fact, family: current.slice(member.before.length, -member.after.length) };

  // The name of a font can have dots in it.
  const catalogue = /^font[._-]catalog\.(.+?)(?:\.(?:normal|bold|italic|bold[_-]italic))?$/i.exec(current);
  const fonts = indexOf(RENDERER_FACTS).get('font_catalog');
  return catalogue && fonts ? { fact: fonts, ...(catalogue[1] === 'merge' ? {} : { family: catalogue[1] }) } : undefined;
}

/** What is known about a name in a theme. */
export type KeyJudgement =
  | ({ readonly state: 'known' } & FoundSetting)
  /** The renderer never reads this name, but another setting does what it says. */
  | { readonly state: 'other-name'; readonly use: string }
  /** Made of words that settings are made of, such as a value the theme declares for its calculations. */
  | { readonly state: 'plausible' }
  /** Nothing reads it. */
  | { readonly state: 'unknown' };

/** One side at the end of a name, or before the property of a border. */
const SIDE = /_(?:top|right|bottom|left)(?=$|_width$|_color$|_style$)/;

/** A key as the renderer reads it: capitals count, except in the name the author chose. */
function asRead(key: string, { fact, family }: FoundSetting): string {
  // An extension reads the name as its manifest has it, which can have capitals.
  if (fact.contributedBy !== undefined) return key.replaceAll(/[.-]/g, '_') === fact.key.replaceAll(/[.-]/g, '_') ? key : fact.key;
  if (family === undefined) return key.toLowerCase();
  // The words before the name can have the same letters in them. The list of fonts has no place for a name in its key.
  const at = key.indexOf(family, fact.key.includes('<name>') ? fact.key.indexOf('<name>') : fact.key.length + 1);
  return key.slice(0, at).toLowerCase() + family + key.slice(at + family.length).toLowerCase();
}

/** The words that settings end in. */
const LAST_WORDS: ReadonlySet<string> = new Set(RENDERER_FACTS.map(({ key }) => canonicalThemeKey(key).split('_').at(-1) ?? ''));

/** The setting that takes a value for each side, when `canonical` names one of them. */
function sidesOf(canonical: string): SettingFact | undefined {
  const whole = canonical.replace(SIDE, '');
  if (whole === canonical) return undefined;
  const fact = findSetting(whole)?.fact;
  return fact?.forms.some(({ kind }) => kind === 'sides') ? fact : undefined;
}

/**
 * Say what the renderer makes of a name in a theme.
 *
 * A name that matches no setting is not simply wrong: a theme may declare values of its own and use them
 * in calculations. So only one that ends in no word of any setting counts as unknown.
 *
 * @param key - The key as written, with a dot between nested names.
 * @param facts - The settings of enabled extensions, or everything from {@link themeSettingFacts}.
 * @returns The setting, the name to use instead, or how likely it is to mean something.
 */
export function judgeKey(key: string, facts?: readonly SettingFact[]): KeyJudgement {
  const found = findSetting(key, facts);
  if (found) {
    const current = asRead(key, found);
    return current === key ? { state: 'known', ...found } : { state: 'other-name', use: current };
  }
  const canonical = canonicalThemeKey(key);
  const other = sidesOf(canonical) ?? findSetting(canonical.replaceAll('colour', 'color'), facts)?.fact;
  if (other) return { state: 'other-name', use: other.key };
  return { state: LAST_WORDS.has(canonical.split('_').at(-1) ?? '') ? 'plausible' : 'unknown' };
}

/** How the value of an extension's setting is written. Its manifest says less than is known of others. */
const CONTRIBUTED_FORMS: Readonly<Record<PdfExtensionCatalogueEntry['manifest']['themeKeys'][number]['valueKind'], ValueForm>> = {
  colour: { kind: 'colour', transparent: true },
  font: { kind: 'font' },
  measurement: { kind: 'length', units: ['pt', 'in', 'cm', 'mm', 'px', 'pc', 'em', 'rem', '%', 'vw', 'vh'] },
  number: { kind: 'number' },
  boolean: { kind: 'flag' },
  string: { kind: 'text' },
  // The manifest does not list the words.
  keyword: { kind: 'unknown' },
};

/** A plain name made from a key: `license-page.font-color` becomes "License page font color". */
function plainName(key: string): string {
  const words = key.replaceAll(/[._-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The settings of the extensions a project has enabled.
 *
 * Only of those: the extension's own code reads its settings, so without it nothing does.
 *
 * @param entries - The catalogue as the server assembled it.
 * @param enabledIds - The ids the project has enabled.
 * @returns One fact for each setting, with the extension it belongs to.
 */
export function extensionThemeSettings(entries: readonly PdfExtensionCatalogueEntry[], enabledIds: readonly string[]): readonly SettingFact[] {
  const enabled = new Set(enabledIds);
  // An extension the deployment no longer offers is not loaded either, even if the project still lists it.
  return entries
    .filter(({ available, manifest }) => available && enabled.has(manifest.id))
    .flatMap(({ manifest }) =>
      manifest.themeKeys.map((setting): SettingFact => ({
        key: setting.key,
        forms: [CONTRIBUTED_FORMS[setting.valueKind]],
        // An empty default in a manifest means that the setting has none.
        ...(setting.default ? { defaultValue: setting.default } : {}),
        source: 'renderer',
        group: 'extensions',
        section: manifest.displayName,
        label: plainName(setting.key),
        description: setting.description,
        common: true,
        onInvalid: { outcome: 'misrendered' },
        contributedBy: manifest.displayName,
      })),
    );
}
