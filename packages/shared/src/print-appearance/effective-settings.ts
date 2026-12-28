/**
 * @file What a control shows for each setting: its value in the PDF, where that comes from, and what
 * would be there without the theme's own one.
 */

import { groupBy } from '../group-by';
import { judgeValue, type Judgement } from '../render-config/judge-theme-value';
import type { SettingFact, SettingOverride } from '../render-config/setting-fact';
import { findSetting, themeSettingFacts } from '../render-config/theme-catalogue';
import type { ParsedTheme } from './parse-theme';
import { themeReferences } from './resolve-values';
import { finishThemeValues, resolveThemeChain, type ResolvedChain, type ResolvedChainPart, type ThemeValueOrigin } from './theme-cascade';
import type { ThemeChain } from './theme-chain';
import type { ThemeDefinition, ThemeSource } from './theme-source';
import { isSideColourList, loadedColour, loadedColourList, numberValue } from './units';

/**
 * Where a value comes from: a theme, the more general setting it follows, or the renderer itself, which
 * fills in a few that no theme sets.
 */
export type SettingOrigin = ThemeValueOrigin | { readonly follows: string } | { readonly renderer: true };

/** A value with its origin. Both are absent when nothing sets it. */
export interface SettingValue {
  /**
   * The value the renderer uses, after references and arithmetic. It is `null` for a role that takes the
   * value away which its text would have, such as the colour of code. Elsewhere that is the same as no value.
   */
  readonly value?: unknown;
  /** Where it comes from. */
  readonly origin?: SettingOrigin;
}

/** Something that wins over a setting: a more specific setting that is set, or an option of the project. */
export type SettingWinner = SettingOverride | { readonly option: string; readonly value: string };

/** What is known about a setting in one theme. */
export interface EffectiveSetting extends SettingValue {
  /** The name the renderer stores it under, such as `role_big-red_font_color`. Definitions have it as their key. */
  readonly flat: string;
  /** The setting. That of a role, an admonition or a font has a `<name>` in its key. */
  readonly fact: SettingFact;
  /** The name the author chose, for a setting of a role or an admonition. */
  readonly family?: string;
  /** Whether this theme sets it. It is `unknown` when a theme that this one extends cannot be used. */
  readonly state: 'defined' | 'inherited' | 'unknown';
  /** Where this theme sets it: the place that counts. The font catalogue has many, so it has none here. */
  readonly definition?: ThemeDefinition;
  /** Whether the renderer accepts what this theme writes. */
  readonly judgement?: Judgement;
  /** What it would be if this theme did not set it. Absent when that is unknown. */
  readonly inherited?: SettingValue;
  /** Whether what this theme writes is at present the same as what it would inherit. */
  readonly equalsInherited?: boolean;
  /** Other places where this theme sets it, which do nothing. */
  readonly ineffective: readonly ThemeDefinition[];
  /** What wins over it. */
  readonly overriddenBy: readonly SettingWinner[];
  /** The places in this theme that calculate with it. */
  readonly usedBy: readonly ThemeDefinition[];
  /**
   * The settings that a theme this one extends has already calculated from its own value. They do not
   * follow a change here.
   */
  readonly calculatedByParents: readonly string[];
}

/** What effective values are worked out from. */
export interface EffectiveSettingsInput {
  /** The theme's text, as read. */
  readonly source: ThemeSource;
  /** The theme with those it extends. */
  readonly chain: ThemeChain;
  /** Every setting, from {@link themeSettingFacts}. */
  readonly facts?: readonly SettingFact[];
  /** The attributes that the project's options give a document, such as `pdf-page-size`. */
  readonly projectOptions?: Readonly<Record<string, string>>;
}

/** The project options that win over a theme, with the setting they replace. */
const OPTION_SETTINGS: ReadonlyMap<string, string> = new Map([
  ['page.size', 'pdf-page-size'],
  ['page.layout', 'pdf-page-layout'],
  ['base.hyphens', 'hyphens'],
]);

/** The settings the renderer fills in, so that each has a value although no theme sets it. */
const FILLED: ReadonlySet<string> = new Set(finishThemeValues(new Map([['heading_font_family', 'Courier']])).keys());

const NAME = '<name>';

/** The flat key the renderer stores a setting under. */
const flatKeyOf = (key: string): string => key.replaceAll(/[.-]/g, '_');

/** A setting under the key it has in this theme. */
interface Subject {
  readonly key: string;
  readonly flat: string;
  readonly fact: SettingFact;
  readonly family?: string;
}

/** The setting of a role or an admonition that a flat key means. Capitals count, except in the name. */
function familySubject(flat: string, facts: readonly SettingFact[]): Subject | undefined {
  const found = findSetting(flat, facts);
  if (found?.family === undefined) return undefined;
  const key = found.fact.key.replace(NAME, found.family);
  const [before, after] = found.fact.key.split(NAME).map((part) => flatKeyOf(part));
  return `${before}${found.family}${after}` === flat ? { key, flat, fact: found.fact, family: found.family } : undefined;
}

/** A value as the renderer holds it: a colour is six digits however it was written, a number is one. */
function asLoaded({ forms }: SettingFact, value: unknown): unknown {
  if (isSideColourList(value)) return value;
  if (forms.some(({ kind }) => kind === 'colour')) return value === undefined ? undefined : loadedColour(value);
  return Array.isArray(value) ? value.map((part: unknown) => numberValue(part) ?? part) : (numberValue(value) ?? value);
}

/** Digits after the point that can make a difference on a page. A calculated value has up to sixteen of them. */
const SEEN_DIGITS = 4;

/** A value as a text that is the same for all that look the same. */
const comparable = (value: unknown): string | undefined => JSON.stringify(value, (_key, part: unknown) => (typeof part === 'number' ? Number(part.toFixed(SEEN_DIGITS)) : part));

/** Works out the settings of one theme. */
class EffectiveSettingsReader {
  private readonly resolved: ResolvedChain;
  private readonly subjects: ReadonlyMap<string, Subject>;
  /** The definitions of this theme by flat key, first those that count. */
  private readonly definitions: ReadonlyMap<string, readonly ThemeDefinition[]>;
  private readonly usedBy: ReadonlyMap<string, readonly ThemeDefinition[]>;
  private readonly calculatedByParents: ReadonlyMap<string, ReadonlySet<string>>;
  private readonly winners: ReadonlyMap<string, readonly SettingOverride[]>;
  private readonly fonts: ReadonlySet<string>;

  constructor(private readonly input: Required<EffectiveSettingsInput>) {
    const { source, chain, facts } = input;
    this.resolved = resolveThemeChain(chain);
    const plain = facts.filter(({ key }) => !key.includes(NAME)).map((fact): Subject => ({ key: fact.key, flat: flatKeyOf(fact.key), fact }));
    const known = new Set(plain.map(({ flat }) => flat));
    const written = new Set([...this.resolved.result.origins.keys(), ...source.definitions.map(({ key }) => key)]);
    const chosen = [...written].flatMap((flat) => (known.has(flat) ? [] : (familySubject(flat, facts) ?? [])));
    this.subjects = new Map([...plain, ...chosen].map((subject) => [subject.key, subject]));
    this.definitions = groupBy(source.definitions.toSorted((a, b) => Number(a.replacedBy !== undefined) - Number(b.replacedBy !== undefined)), ({ key }) => key);
    this.usedBy = groupedByReference(source.definitions.filter(({ replacedBy }) => replacedBy === undefined));
    this.calculatedByParents = this.readParentCalculations();
    this.winners = this.readWinners();
    this.fonts = new Set(this.resolved.result.fontFamilies.map(({ name }) => name));
  }

  read(): ReadonlyMap<string, EffectiveSetting> {
    return new Map([...this.subjects.values()].map((subject) => [subject.key, this.settingOf(subject)]));
  }

  private settingOf(subject: Subject): EffectiveSetting {
    const { key, flat, fact, family } = subject;
    const { source, projectOptions } = this.input;
    const { broken, unresolved, inherited: before, result } = this.resolved;
    const [definition, ...rest] = this.definitions.get(flat) ?? [];
    const counts = definition !== undefined && definition.replacedBy === undefined;
    const isCatalogue = flat === 'font_catalog' && source.declaresFamilies;
    const option = OPTION_SETTINGS.get(key);
    const common = {
      flat,
      fact,
      ...(family === undefined ? {} : { family }),
      ineffective: counts || definition === undefined ? rest : [definition, ...rest],
      overriddenBy: [
        ...(option !== undefined && Object.hasOwn(projectOptions, option) ? [{ option, value: projectOptions[option] }] : []),
        ...(this.winners.get(key) ?? []),
      ],
      usedBy: this.usedBy.get(flat) ?? [],
      calculatedByParents: [...(this.calculatedByParents.get(flat) ?? [])],
    };
    if (!counts && !isCatalogue) return { ...common, ...(broken ? { state: 'unknown' } : { state: 'inherited', ...this.valueOf(subject) }) };

    // Without the theme it refers to, what a value comes to cannot be told.
    const own = broken && unresolved.has(flat) ? {} : this.valueOf(subject);
    const inherited = broken ? undefined : (setIn(before, subject) ?? this.valueWithoutThemes(subject, this.filledWithout(flat)));
    const judged = this.judge(subject, definition);
    return {
      ...common,
      state: 'defined',
      ...(definition === undefined ? {} : { definition }),
      judgement: judged.state === 'calculated' && 'value' in own ? { ...judged, result: own.value } : judged,
      ...own,
      ...(inherited === undefined ? {} : { inherited, equalsInherited: isCatalogue ? comparable(before.fontFamilies) === comparable(result.fontFamilies) : comparable(own.value) === comparable(inherited.value) }),
    };
  }

  /** Judge what this theme sets, with the values that the renderer has at that line. */
  private judge({ flat, fact }: Subject, definition: ThemeDefinition | undefined): Judgement {
    const { broken, unresolved, result, refusal } = this.resolved;
    const fonts = this.fonts;
    if (broken) return judgeValue(fact, definition?.value);
    const judged = judgeValue(fact, definition?.value, { fonts, values: result.values });
    const value = fontValueOf(flat, result) ?? result.values.get(flat);
    if (definition === undefined || value === undefined || refusal !== undefined || themeReferences(definition.value).length === 0) return judged;
    // The renderer reads from the top down. A setting that is set again further down had another value at this
    // line, and the name of one that has none yet is left as it is.
    const loaded = judgeValue(fact, value, { fonts, values: new Map() });
    if (loaded.state !== 'not-accepted') return judged.state === 'calculated' ? judged : { state: 'calculated' };
    if (!unresolved.has(flat)) return loaded;
    const [later] = [...new Set(themeReferences(definition.value))]
      .flatMap((name) => this.definitions.get(name)?.find(({ keyFrom }) => keyFrom > definition.keyFrom) ?? [])
      .toSorted((a, b) => a.keyFrom - b.keyFrom);
    return { ...loaded, ...(later === undefined ? {} : { setLater: later.path.join('.') }) };
  }

  /** The value of a setting in the finished theme. */
  private valueOf(subject: Subject, asked: ReadonlySet<string> = new Set()): SettingValue {
    const { result } = this.resolved;
    if (subject.flat === 'extends') return this.input.source.parents.length > 0 ? { value: this.input.source.parents } : {};
    return setIn(result, subject) ?? this.valueWithoutThemes(subject, result.origins.has(subject.flat) ? undefined : result.values.get(subject.flat), asked);
  }

  /** The value of a setting that no theme sets: what the renderer filled in, or that of a more general one. */
  private valueWithoutThemes({ key, fact, family }: Subject, filled: unknown, asked: ReadonlySet<string> = new Set()): SettingValue {
    const more = new Set([...asked, key]);
    const followed = (fact.fallsBackTo ?? []).flatMap((name) => this.subjects.get(family === undefined ? name : name.replace(NAME, family)) ?? []);
    for (const [index, general] of followed.entries()) {
      if (more.has(general.key)) continue;
      const found = index < followed.length - 1 ? setIn(this.resolved.result, general) : this.valueOf(general, more);
      const value = partTaken(found?.value, general.fact, fact);
      // The renderer may have filled in something else than the more general setting has.
      if (value !== undefined && (filled === undefined || filled === value)) return { value, origin: { follows: general.key } };
    }
    return filled === undefined ? {} : { value: filled, origin: { renderer: true } };
  }

  /** What the renderer would fill in for a setting if this theme did not set it. */
  private filledWithout(flat: string): unknown {
    if (!FILLED.has(flat)) return undefined;
    const values = new Map(this.resolved.result.values);
    values.delete(flat);
    return finishThemeValues(values).get(flat);
  }

  /** For each value of a parent, what the parents calculated from it that this theme leaves as it is. */
  private readParentCalculations(): ReadonlyMap<string, ReadonlySet<string>> {
    const calculated = new Map<string, Set<string>>();
    const parents = this.input.chain.entries.slice(0, -1).flatMap(({ theme }) => theme ?? []);
    for (const { key, value } of parents.flatMap(({ entries }: ParsedTheme) => entries)) {
      if (this.resolved.result.origins.get(key) !== this.resolved.inherited.origins.get(key)) continue;
      for (const reference of themeReferences(value)) calculated.set(reference, (calculated.get(reference) ?? new Set()).add(key));
    }
    return calculated;
  }

  /** For each setting, the more specific ones that are set. */
  private readWinners(): ReadonlyMap<string, readonly SettingOverride[]> {
    const winners = new Map<string, SettingOverride[]>();
    for (const subject of this.subjects.values()) {
      const { key, fact, family } = subject;
      if (setIn(this.resolved.result, subject) === undefined) continue;
      const beaten: readonly SettingOverride[] = [...(fact.overrides ?? []), ...(fact.fallsBackTo ?? []).map((general) => ({ key: general, when: 'always' }) as const)];
      for (const { key: general, when } of beaten) {
        const loser = family === undefined ? general : general.replace(NAME, family);
        winners.set(loser, [...(winners.get(loser) ?? []), { key, when }]);
      }
    }
    return winners;
  }
}

/** The value a theme of the chain sets, unless it is one that the renderer treats as none. */
function setIn(part: ResolvedChainPart, { flat, fact }: Subject): SettingValue | undefined {
  const origin = part.origins.get(flat);
  if (origin === undefined) return undefined;
  const value = fontValueOf(flat, part) ?? asLoaded(fact, part.values.get(flat));
  if (value === null && fact.key.startsWith('role.')) return { value, origin };
  const isSet = value !== undefined && value !== null && (value !== false || judgeValue(fact, false).state === 'accepted');
  return isSet ? { value, origin } : undefined;
}

/** Whether a value of this setting may be a list with one value for each side or direction. */
const takesList = ({ forms }: SettingFact): boolean => forms.some(({ kind }) => kind === 'sides' || kind === 'pair' || kind === 'list');

/**
 * What a setting takes from the value of a more general one. The lines inside a table are like its top
 * and left border, and the line below its head is like those between its rows.
 */
function partTaken(value: unknown, general: SettingFact, fact: SettingFact): unknown {
  const isColour = general.key.endsWith('-color');
  if (!Array.isArray(value) || (isColour && !isSideColourList(value))) return value;
  const sides: readonly unknown[] = value;
  if (!takesList(fact)) return sides[0] ?? undefined;
  if (!fact.key.startsWith('table.grid-') || sides.length < 3) return value;
  const topAndLeft = [sides[0], sides[3] ?? sides[1]];
  return isColour ? loadedColourList(topAndLeft) : topAndLeft;
}

/** The declared fonts, which the cascade keeps apart from the other values. */
function fontValueOf(flat: string, { fontFamilies, fontFallbacks }: ResolvedChainPart): readonly string[] | undefined {
  if (flat === 'font_catalog') return fontFamilies.map(({ name }) => name);
  return flat === 'font_fallbacks' ? fontFallbacks : undefined;
}

/** Definitions by the names they calculate with. */
function groupedByReference(definitions: readonly ThemeDefinition[]): ReadonlyMap<string, readonly ThemeDefinition[]> {
  const uses = definitions.flatMap((definition) => [...new Set(themeReferences(definition.value))].map((reference) => ({ reference, definition })));
  return new Map([...groupBy(uses, ({ reference }) => reference)].map(([reference, users]) => [reference, users.map(({ definition }) => definition)]));
}

/**
 * Work out every setting of a theme.
 *
 * @param input - The theme, those it extends, and the options of the project.
 * @returns The settings by dotted name, such as `heading.h2-font-color`. One of a role or an admonition
 *   has the chosen name in it, and is there when a theme of the chain sets it.
 */
export function effectiveSettings({ source, chain, facts = themeSettingFacts(), projectOptions = {} }: EffectiveSettingsInput): ReadonlyMap<string, EffectiveSetting> {
  return new EffectiveSettingsReader({ source, chain, facts, projectOptions }).read();
}
