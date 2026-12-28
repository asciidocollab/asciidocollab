/**
 * @file Plans a change to a theme file, as the smallest changes to its text.
 *
 * Controls know settings and values; the file has spellings, headings, comments and the order the
 * member chose. This stands between the two and changes nothing by itself.
 *
 * After planning, the result is read again and compared with the file as it was. If anything differs
 * that was not asked for, the change is refused. So a file written in a way that nobody thought of here
 * costs the member a change by hand, and never a setting.
 */

import { ChangeSet } from '@codemirror/state';
import {
  BUILT_IN_FONTS,
  effectiveSettings,
  findSetting,
  judgeName,
  readThemeSource,
  resolveThemeChain,
  themeReferences,
  themeSettingFacts,
  type EffectiveSetting,
  type NameProblem,
  type SettingFact,
  type SettingFamily,
  type ThemeBlock,
  type ThemeDefinition,
  type ThemeFontFamily,
  type ThemeSource,
} from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { FACE_STYLES } from '@/lib/print-preview/font-faces';
import { distinctName, hasFiles, STYLE_KEYS, type DeclaredFont } from './project-fonts';
import { DEFAULT_PARENT } from './parent-themes';
import { nameIn, themeNames, type NameFamily } from './setting-names';
import { definitionText, textOf } from './setting-input';
import { applyTextEdits, commentsOf, ThemeText, type TextEdit } from './theme-text';
import { movedText, roundedToWrite, sameValue, textBehind, valueText, type ThemeValue } from './theme-value-text';
import { expanded, itemsOf, nothingFor, partsOf, themeValueOf } from './value-parts';

/** What the file said when the member began to enter a value. A newer one is then not replaced. */
export interface SeenValue {
  /** The text of the value, or `undefined` when the file did not have the setting. */
  readonly text: string | undefined;
}

/** A change to a theme. Settings have their dotted names, such as `heading.h2-font-color`. */
export type ThemeEdit =
  | { readonly kind: 'set-value'; readonly key: string; readonly value: ThemeValue; readonly seen?: SeenValue }
  /** One value of several, such as the left margin. The others stay as they are in the PDF. */
  | { readonly kind: 'set-part'; readonly key: string; readonly part: number; readonly value: ThemeValue; readonly seen?: SeenValue }
  /** Let one value of several be what it would be without this theme. */
  | { readonly kind: 'reset-part'; readonly key: string; readonly part: number }
  /** Let settings be what they would be without this theme. */
  | { readonly kind: 'reset'; readonly keys: readonly string[] }
  /** Take out everything that the file says about a role or a kind of admonition. */
  | { readonly kind: 'remove-name'; readonly family: NameFamily; readonly name: string }
  /** Give a role or a kind of admonition another name, wherever the file has it. */
  | { readonly kind: 'rename-name'; readonly family: NameFamily; readonly name: string; readonly to: string }
  /** Base the theme on other themes, given as the renderer expects their names. */
  | { readonly kind: 'set-parents'; readonly parents: readonly string[] }
  /** Set a font that the theme may not have yet, and declare it if so. */
  | { readonly kind: 'use-project-font'; readonly key: string; readonly font: DeclaredFont; readonly seen?: SeenValue };

/** Why a change is not made. */
export type ThemeEditRefusal =
  /** The file cannot be read as it is. */
  | { readonly reason: 'unreadable' }
  /** The value is another one than the member saw. The text is that of now, if the file still has the setting. */
  | { readonly reason: 'changed'; readonly text: string | undefined }
  | { readonly reason: 'unknown-setting' }
  /** A name chosen for a role or an admonition that the PDF cannot use. */
  | { readonly reason: 'name'; readonly problem: NameProblem }
  /** A value that no theme file can hold. */
  | { readonly reason: 'value' }
  /** The place in the file is shared with others, so that changing it would change them too. */
  | { readonly reason: 'shared'; readonly line: number }
  /** Other settings of the file calculate with the value and would lose it. */
  | { readonly reason: 'used'; readonly lines: readonly number[] }
  /** The value would refer to one that is set further down, which the renderer does not know yet at that point. */
  | { readonly reason: 'set-later'; readonly lines: readonly number[] }
  /** The font of the theme that would go is used by other settings of the file. */
  | { readonly reason: 'font-used'; readonly lines: readonly number[] }
  /** The renderer takes an icon from one theme as a whole, and the file has other values of this one. */
  | { readonly reason: 'icon' }
  /** The change would need values of a theme that this one extends, and that theme is not loaded or cannot be used. */
  | { readonly reason: 'parent-unknown' }
  /** The file is written in a way in which something else would change as well. */
  | { readonly reason: 'other-changes' };

/** The changes to the text, none when the file says it already, or the reason against them. */
export type ThemeEditPlan = { readonly edits: readonly TextEdit[] } | { readonly refused: ThemeEditRefusal };

/** What is known about the theme besides its text. */
export interface ThemeEditContext {
  /** Every setting, from `themeSettingFacts`. */
  readonly facts?: readonly SettingFact[];
  /** What the settings come to, from `effectiveSettings`. */
  readonly settings?: ReadonlyMap<string, EffectiveSetting>;
  /** The fonts the theme can use, with those of the themes it extends. */
  readonly families?: readonly ThemeFontFamily[];
}

/** A setting as the file may have it. */
interface Target {
  /** The dotted name with the chosen name in it. */
  readonly dotted: string;
  /** The same text as the renderer stores it, so that places in one are places in the other. */
  readonly flat: string;
  /** What is known about it. The files of a font have no facts of their own. */
  readonly fact?: SettingFact;
  /** The name an author chose, what it is the name of, and where it is in the two above. */
  readonly family?: { readonly id: SettingFamily['id']; readonly name: string; readonly from: number; readonly to: number };
}

/** What a finished change must have done. */
interface Expected {
  readonly edits: readonly TextEdit[];
  /** The settings that may differ. */
  readonly keys: ReadonlySet<string>;
  /** Which value a setting must have. */
  readonly value?: { readonly key: string; readonly is: unknown };
  /** The font it declares, and whether the theme then keeps the fonts of those it extends. */
  readonly font?: DeclaredFont & { readonly merges: boolean };
  /** Whether it takes out all fonts that the theme declares. */
  readonly dropsFonts?: boolean;
  /** What a name is changed to. Nothing else may differ. */
  readonly renaming?: Renaming;
}

/** Another name for a role or a kind of admonition. */
interface Renaming {
  readonly family: NameFamily;
  readonly name: string;
  readonly to: string;
}

const NAME = '<name>';
const PARENTS_KEY = 'extends';

/** Said outright, as the editor would otherwise count a line that ends in two characters as if it had one. */
const LINE_END = '\n';

const FONT_CATALOGUE = 'font.catalog.';
const FONTS_KEY = 'font_catalog';
const ICON = `admonition.icon.${NAME}.`;
const FONT_MERGE = targetNamed(FONT_CATALOGUE, '', 'merge');

type Refusal = Extract<ThemeEditPlan, { refused: ThemeEditRefusal }>;
type Planned = Expected | Refusal;

const NOTHING_TO_DO: Expected = { edits: [], keys: new Set() };
const NO_SUCH_VALUE: Refusal = { refused: { reason: 'value' } };
const PARENT_UNKNOWN: Refusal = { refused: { reason: 'parent-unknown' } };

const isNewer = (seen: SeenValue | undefined, now: string | undefined): boolean => seen !== undefined && seen.text !== now;

const isInEffect = ({ replacedBy }: ThemeDefinition): boolean => replacedBy === undefined;

/** Whether a theme that this one extends is not loaded or cannot be used. No setting has a known origin then. */
const lacksParents = (settings: ReadonlyMap<string, EffectiveSetting>): boolean => [...settings.values()].some(({ state }) => state === 'unknown');

function flattened(dotted: string): string {
  return dotted.replaceAll(/[.-]/g, '_');
}

/** A setting with a chosen name between the two parts of its own. */
function targetNamed(before: string, name: string, after: string, id: SettingFamily['id'] = 'font', fact?: SettingFact): Target {
  return {
    dotted: before + name + after,
    flat: flattened(before) + name + flattened(after),
    ...(fact === undefined ? {} : { fact }),
    ...(name === '' ? {} : { family: { id, name, from: before.length, to: before.length + name.length } }),
  };
}

/** Find a setting by its dotted name. */
function targetOf(key: string, facts: readonly SettingFact[]): Target | undefined {
  const found = findSetting(key, facts);
  if (found === undefined) return undefined;
  const { fact, family } = found;
  const [before, after] = fact.key.split(NAME);
  if (family === undefined || after === undefined) return { dotted: fact.key, flat: flattened(fact.key), fact };
  return targetNamed(before, family, after, before.startsWith('role.') ? 'role' : 'admonition', fact);
}

/** Texts of which none is missing. */
function complete(texts: readonly (string | undefined)[]): readonly string[] | undefined {
  const found = texts.filter((text) => text !== undefined);
  return found.length === texts.length ? found : undefined;
}

/** Plans changes to one text. */
class Planner {
  private readonly file: ThemeText;

  constructor(
    text: string,
    private readonly source: ThemeSource,
    private readonly facts: readonly SettingFact[],
    private readonly settings: ReadonlyMap<string, EffectiveSetting>,
  ) {
    this.file = new ThemeText(text, source);
  }

  plan(edit: Exclude<ThemeEdit, { font: DeclaredFont }>): Planned {
    if (edit.kind === 'set-parents') return this.setParents(edit.parents);
    if (edit.kind === 'remove-name') return this.removeName(edit);
    if (edit.kind === 'rename-name') return this.rename(edit);
    const keys = edit.kind === 'reset' ? edit.keys : [edit.key];
    const targets = keys.flatMap((key) => targetOf(key, this.facts) ?? []);
    if (targets.length < keys.length) return { refused: { reason: 'unknown-setting' } };
    if (edit.kind === 'reset') return this.reset(targets);

    const [target] = targets;
    // It has files under names, and the names alone declare nothing.
    if (target.flat === FONTS_KEY) return NO_SUCH_VALUE;
    const definition = this.definitionOf(target.flat);
    if (edit.kind !== 'set-value') return definition?.indirect ? { refused: { reason: 'shared', line: definition.line } } : this.setPart(target, definition, edit);
    return this.refusedNewer(target, edit.value, edit.seen) ?? this.write(target, edit.value);
  }

  /** The reason against a value, when the file has another one by now than the member saw. */
  refusedNewer(target: Target, value: ThemeValue, seen: SeenValue | undefined): Refusal | undefined {
    const definition = this.definitionOf(target.flat);
    const now = definition === undefined ? undefined : definitionText(definition);
    return isNewer(seen, now) && !sameValue(definition?.value, value) ? { refused: { reason: 'changed', text: now } } : undefined;
  }

  /** Make a value another one, and leave alone the parts of it that stay. */
  private rewrite(definition: ThemeDefinition, value: ThemeValue): Planned {
    const { key, value: old, parts, text } = definition;
    if (sameValue(old, value)) return NOTHING_TO_DO;
    const refusal = this.refusedOrder(definition, value);
    if (refusal !== undefined) return refusal;
    if (typeof value !== 'object' || value === null || parts === undefined || !Array.isArray(old)) {
      const written = valueText(value, text);
      if (written === undefined) return NO_SUCH_VALUE;
      return this.changed(key, this.file.replaceValue(definition, textBehind(definition.path.at(-1) ?? '', written, value)), value);
    }
    const texts = complete(value.map((part, index) => (index < parts.length && sameValue(old[index], part) ? parts[index].text.trimEnd() : valueText(part, parts[index]?.text))));
    return texts === undefined ? NO_SUCH_VALUE : this.changed(key, this.file.replaceParts(definition, texts), value);
  }

  private setPart(target: Target, definition: ThemeDefinition | undefined, edit: Extract<ThemeEdit, { part: number }>): Planned {
    const parts = (target.fact === undefined ? undefined : partsOf(target.fact)) ?? { names: [] };
    const { names, of } = parts;
    if (!Object.hasOwn(names, edit.part)) return NO_SUCH_VALUE;
    if ((definition === undefined || edit.kind === 'reset-part') && lacksParents(this.settings)) return PARENT_UNKNOWN;
    const setting = this.settings.get(target.dotted);
    // Nothing stands for a value that is not there, but never for one that is and cannot be taken apart.
    if ([definition?.value, setting?.value, setting?.inherited?.value].some((there) => there !== undefined && themeValueOf(there) === undefined)) return { refused: { reason: 'other-changes' } };
    const partsIn = (value: unknown, nothing = nothingFor(of)): readonly ThemeValue[] => expanded(itemsOf(themeValueOf(value) ?? nothing, parts), names.length);
    // Nobody wrote these values: the renderer calculated them.
    const partsInUse = (value: unknown): readonly ThemeValue[] => partsIn(value).map((part) => roundedToWrite(part));
    const value = edit.kind === 'set-part' ? edit.value : partsInUse(setting?.inherited?.value)[edit.part];
    const now = definition === undefined ? undefined : textOf(partsIn(definition.value, null)[edit.part]);
    if (edit.kind === 'set-part' && isNewer(edit.seen, now) && now !== textOf(value)) return { refused: { reason: 'changed', text: now } };
    if (definition === undefined) return this.add(target, partsInUse(setting?.value).with(edit.part, value));

    const old = partsIn(definition.value);
    if (sameValue(old[edit.part], value)) return NOTHING_TO_DO;
    const refusal = this.refusedOrder(definition, value);
    if (refusal !== undefined) return refusal;
    const values = old.with(edit.part, value);
    // A single value is repeated as the member wrote it, such as `$base_font_size`.
    const isList = Array.isArray(definition.value) && definition.parts?.length === itemsOf(definition.value, parts).length;
    const written = isList ? (definition.parts ?? []).map((part) => part.text.trimEnd()) : [definition.text.trimEnd()];
    const texts = complete(
      expanded(written, names.length).map((text, index) => {
        if (index === edit.part) return valueText(value, isList ? text : '');
        return isList && index < written.length && text !== '' ? text : movedText(text, values[index]);
      }),
    );
    if (texts === undefined) return NO_SUCH_VALUE;
    const edits = isList ? this.file.replaceParts(definition, texts) : this.file.replaceValue(definition, `[${texts.join(', ')}]`);
    return this.changed(definition.key, edits, values);
  }

  private changed(key: string, edits: readonly TextEdit[], value: ThemeValue): Expected {
    return { edits, keys: new Set([key]), value: { key, is: value } };
  }

  /** The settings of this file that a value refers to. A setting that refers to itself means its value of before. */
  private referredTo(flat: string, value: ThemeValue): readonly ThemeDefinition[] {
    const names = new Set(themeReferences(value));
    return this.source.definitions.filter((definition) => definition.key !== flat && isInEffect(definition) && names.has(definition.key)).toSorted((a, b) => a.keyFrom - b.keyFrom);
  }

  /** Why a value cannot refer to something new from where the setting is. The renderer calculates from the top down. */
  private refusedOrder({ key, value: old, keyFrom }: ThemeDefinition, value: ThemeValue): Refusal | undefined {
    const before = new Set(themeReferences(old));
    const later = this.referredTo(key, value).filter((other) => other.keyFrom > keyFrom && !before.has(other.key));
    return later.length === 0 ? undefined : { refused: { reason: 'set-later', lines: later.map(({ line }) => line) } };
  }

  /** Put a setting under the innermost heading that the file has for it. */
  add(target: Target, value: ThemeValue): Planned {
    const { dotted, flat, family } = target;
    const isPartOfName = (length: number): boolean => family !== undefined && length >= family.from && length < family.to;
    const heading = [...this.source.blocks, ...this.source.definitions.filter(({ text }) => text === '')]
      .filter(({ key, replacedBy }) => replacedBy === undefined && flat.startsWith(`${key}_`) && !isPartOfName(key.length))
      .toSorted((a, b) => b.key.length - a.key.length)
      .at(0);
    if (heading?.indirect) return { refused: { reason: 'shared', line: heading.line } };
    const from = heading === undefined ? 0 : heading.key.length + 1;
    if (family !== undefined && from <= family.from) {
      const problem = judgeName(family.id, family.name);
      if (problem !== undefined) return { refused: { reason: 'name', problem } };
    }
    const needed = this.referredTo(flat, value).at(-1);
    const isTooHigh = needed !== undefined && heading !== undefined && this.file.isBelow(needed, heading);
    // The settings of a role count only under its heading.
    if (isTooHigh && family !== undefined) return { refused: { reason: 'set-later', lines: [needed.line] } };
    const place = isTooHigh ? { names: [this.inOneLine(dotted)] } : this.placeFor(target, heading, from);
    const names = complete(place.names);
    const written = valueText(value);
    if (names === undefined || written === undefined) return NO_SUCH_VALUE;
    return this.changed(flat, [this.file.add(place.heading, names, textBehind(names.at(-1) ?? '', written, value), { above: this.usersOf(flat), below: needed })], value);
  }

  /** All names of a setting as one. */
  private inOneLine(dotted: string): string {
    return dotted.replaceAll(/[.-]/g, this.file.separator());
  }

  /** Where a setting goes and under which names, so that none of them is there already with something else. */
  private placeFor({ dotted, flat, family }: Target, heading: ThemeBlock | ThemeDefinition | undefined, from: number): { readonly heading?: ThemeBlock | ThemeDefinition; readonly names: readonly (string | undefined)[] } {
    const names = this.namesOf(dotted, from, family);
    const same = this.source.blocks.find(({ key }) => key === flat)?.path.at(-1);
    if (same !== undefined) {
      const other = same.replaceAll(/[-_]/g, same.includes('-') ? '_' : '-');
      // The renderer takes both marks for the same, and the file for two names.
      return other === same ? { names: [this.inOneLine(dotted)] } : { heading, names: [other] };
    }
    // A value cannot have settings under it, so their names begin with its own.
    const taken = new Set(this.source.definitions.filter(({ text }) => text !== '').map(({ key }) => key));
    const ends = [...dotted.matchAll(/\./g)].map(({ index }) => index).filter((index) => index > from && taken.has(flat.slice(0, index)));
    const end = ends.at(-1);
    if (end === undefined || family !== undefined) return { heading, names };
    const next = `${dotted}.`.indexOf('.', end + 1);
    return { heading, names: [this.inOneLine(dotted.slice(from, next)), ...this.namesOf(dotted, next, family)] };
  }

  /** The settings that are calculated from one that is still to be added, from the top down as the renderer calculates. */
  private usersOf(flat: string): readonly ThemeDefinition[] {
    return this.source.definitions
      .filter((definition) => !definition.indirect && isInEffect(definition) && themeReferences(definition.value).includes(flat))
      .toSorted((a, b) => a.keyFrom - b.keyFrom);
  }

  /** The names of a setting from a place in its dotted name on, with their words joined as in this file. */
  private namesOf(dotted: string, from: number, family: Target['family']): readonly (string | undefined)[] {
    const separator = this.file.separator();
    const own = (text: string): readonly string[] => text.split('.').filter((name) => name !== '').map((name) => name.replaceAll('-', separator));
    if (family === undefined || from > family.from) return own(dotted.slice(from));
    // A word such as `no` is a good name for a role, and needs quotes to be one in a file.
    return [...own(dotted.slice(from, family.from)), valueText(family.name), ...own(dotted.slice(family.to))];
  }

  private reset(targets: readonly Target[]): Planned {
    const keys = new Set(targets.map(({ flat }) => flat));
    const dropsFonts = keys.has(FONTS_KEY);
    if (dropsFonts) {
      for (const { key } of this.source.definitions) if (key.startsWith(`${FONTS_KEY}_`)) keys.add(key);
      const lines = this.usesOfOwnFonts(keys);
      if (lines.length > 0) return { refused: { reason: 'font-used', lines } };
    }
    const planned = this.remove(keys, new Set(targets.filter(({ dotted }) => !this.isSetByParent(dotted)).map(({ flat }) => flat)));
    return 'refused' in planned ? planned : { ...planned, dropsFonts };
  }

  /** The lines, but for those of some settings, with a font that only this theme declares. */
  private usesOfOwnFonts(except: ReadonlySet<string>): readonly number[] {
    const inherited = this.settings.get('font.catalog')?.inherited?.value;
    const others: ReadonlySet<unknown> = new Set([...(Array.isArray(inherited) ? inherited : []), ...BUILT_IN_FONTS]);
    const own: ReadonlySet<unknown> = new Set(this.source.families.map(({ name }) => name).filter((name) => !others.has(name)));
    const isOwn = (value: unknown): boolean => [value].flat().some((name) => own.has(name));
    const written = this.source.definitions.filter((definition) => isInEffect(definition) && definition.key.includes('font') && isOwn(definition.value));
    // The font can also come from a value of another name. A setting that follows another one changes with that.
    const using = new Set([...this.settings.values()].filter(({ flat, value }) => flat.includes('font') && isOwn(value)).map(({ flat }) => flat));
    const calculated = this.source.definitions.filter((definition) => {
      const names = themeReferences(definition.value);
      return isInEffect(definition) && using.has(definition.key) && names.length > 0 && !names.some((name) => using.has(name));
    });
    const lines = [...written, ...calculated].filter(({ key }) => !except.has(key)).map(({ line }) => line);
    return [...new Set(lines)].toSorted((a, b) => a - b);
  }

  private removeName({ family, name }: Omit<Renaming, 'to'>): Planned {
    const keys = new Set(this.definitionsOf(family, name).map(({ key }) => key));
    const kept = new Set([...this.settings].filter(([dotted, setting]) => setting.family === name && this.isSetByParent(dotted)).map(([dotted]) => targetOf(dotted, this.facts)?.flat));
    return this.remove(keys, new Set([...keys].filter((key) => !kept.has(key))));
  }

  /** Take settings out of the file. Nothing may calculate with those that no other theme has. */
  private remove(keys: ReadonlySet<string>, lost: ReadonlySet<string>): Planned {
    const removed = this.source.definitions.filter(({ key }) => keys.has(key));
    // A list of fonts takes away the inherited ones also with nothing in it.
    const empty = keys.has(FONTS_KEY) ? this.source.blocks.filter(({ key, childColumn }) => childColumn === undefined && (key === FONTS_KEY || key.startsWith(`${FONTS_KEY}_`))) : [];
    const shared = [...removed, ...empty].find(({ indirect }) => indirect);
    if (shared !== undefined) return { refused: { reason: 'shared', line: shared.line } };
    const users = this.source.definitions.filter((definition) => !keys.has(definition.key) && isInEffect(definition) && themeReferences(definition.value).some((name) => lost.has(name)));
    if (removed.length > 0 && users.length > 0) return { refused: { reason: 'used', lines: [...new Set(users.map(({ line }) => line))] } };
    return { edits: this.file.remove(removed, empty), keys };
  }

  /** Everything that the file says about a role or a kind of admonition, also what a later line replaces. */
  private definitionsOf(family: NameFamily, name: string): readonly ThemeDefinition[] {
    return this.source.definitions.filter((definition) => nameIn(definition, family)?.name === name);
  }

  private rename(renaming: Renaming): Planned {
    const { family, name, to } = renaming;
    if (name === to) return NOTHING_TO_DO;
    const { own, inherited, usual } = themeNames(this.source, this.settings, family);
    // Other capitals in the same name are no second one.
    const problem = judgeName(family, to, { theme: own.filter((other) => other !== name), parents: [...inherited, ...usual] });
    if (problem !== undefined) return { refused: { reason: 'name', problem } };
    const definitions = this.definitionsOf(family, name);
    if (definitions.length === 0) return { refused: { reason: 'unknown-setting' } };
    const shared = definitions.find(({ indirect }) => indirect);
    if (shared !== undefined) return { refused: { reason: 'shared', line: shared.line } };

    const places = placesOfName(this.source.definitions, renaming);
    const edits: TextEdit[] = [];
    for (const place of [...definitions, ...this.blocksOf(definitions)]) {
      const from = nameStart(place, definitions, family);
      const written = place.path.at(-1) ?? '';
      const at = from - (place.path.join('_').length - written.length);
      // It is in a block around this one, or in this one's settings.
      if (at < 0 || at >= written.length) continue;
      const edit = this.file.renamed(place, written, { from: at, to: at + name.length, insert: to }, at === 0 && written === name ? valueText(to) : undefined);
      if (edit === undefined) return { refused: { reason: 'other-changes' } };
      edits.push(edit);
    }
    const users = this.source.definitions.filter(({ text }) => referencesIn(text, places).length > 0);
    // Only small letters, digits and underscores can be referred to.
    if (users.length > 0 && !/^[\da-z_]+$/.test(to)) return { refused: { reason: 'used', lines: [...new Set(users.map(({ line }) => line))] } };
    for (const { text, valueFrom } of users) edits.push(...referencesIn(text, places).map((from) => ({ from: valueFrom + from, to: valueFrom + from + name.length, insert: to })));
    // Several settings can share one text.
    return { edits: [...new Map(edits.map((edit) => [edit.from, edit])).values()], keys: new Set(places.keys()), renaming };
  }

  /** The blocks that have nothing else in them than some settings. */
  private blocksOf(definitions: readonly ThemeDefinition[]): readonly ThemeBlock[] {
    const wanted = new Set(definitions);
    return this.source.blocks.filter((block) => {
      const inside = this.source.definitions.filter((definition) => isInside(definition, block));
      return inside.length > 0 && inside.every((definition) => wanted.has(definition));
    });
  }

  /** Whether a theme this one extends has a value to calculate with. What the renderer adds later is none. */
  private isSetByParent(dotted: string): boolean {
    const origin = this.settings.get(dotted)?.inherited?.origin;
    return origin !== undefined && !('follows' in origin) && !('renderer' in origin);
  }

  private setParents(parents: readonly string[]): Planned {
    if (sameValue(this.source.parents, parents)) return NOTHING_TO_DO;
    const keys = new Set([PARENTS_KEY]);
    const definition = this.definitionOf(PARENTS_KEY);
    if (definition?.indirect) return { refused: { reason: 'shared', line: definition.line } };
    if (parents.length === 0) return { edits: this.file.remove(this.source.definitions.filter(({ key }) => keys.has(key))), keys };
    const value = parents.length === 1 ? parents[0] : parents;
    if (definition !== undefined) return this.rewrite(definition, value);
    const written = valueText(value);
    return written === undefined ? NO_SUCH_VALUE : this.changed(PARENTS_KEY, [this.file.addFirst(`${PARENTS_KEY}: ${written}`)], value);
  }

  /** Change a setting that has no fact of its own, such as the file of a font. */
  write(target: Target, value: ThemeValue): Planned {
    const definition = this.definitionOf(target.flat);
    if (definition === undefined) return this.add(target, value);
    return definition.indirect ? { refused: { reason: 'shared', line: definition.line } } : this.rewrite(definition, value);
  }

  /** Where the file sets the value that counts. */
  private definitionOf(flat: string): ThemeDefinition | undefined {
    return this.source.definitions.find((definition) => definition.key === flat && isInEffect(definition));
  }
}

const isInside = ({ keyFrom }: ThemeDefinition, { keyTo, to }: ThemeBlock): boolean => keyFrom > keyTo && keyFrom < to;

/** Where a chosen name begins in the names of a line, or in those of a block with such lines. */
function nameStart(place: ThemeDefinition | ThemeBlock, definitions: readonly ThemeDefinition[], family: NameFamily): number {
  const line = 'flow' in place ? definitions.find((definition) => isInside(definition, place)) : place;
  return (line === undefined ? undefined : nameIn(line, family)?.from) ?? 0;
}

/** The stored names of the settings of a role or a kind of admonition, each with the place of its name in it. */
function placesOfName(definitions: readonly ThemeDefinition[], { family, name }: Pick<Renaming, 'family' | 'name'>): ReadonlyMap<string, number> {
  return new Map(
    definitions.flatMap((definition) => {
      const place = nameIn(definition, family);
      return place?.name === name ? [[definition.key, place.from] as const] : [];
    }),
  );
}

/** Where a value uses one of some settings: the places of the chosen name in it. */
function referencesIn(text: string, places: ReadonlyMap<string, number>): readonly number[] {
  return [...text.matchAll(/\$([\da-z_-]+)/g)].flatMap(({ 1: key, index }) => {
    const from = places.get(key.replaceAll('-', '_'));
    return from === undefined ? [] : [index + 1 + from];
  });
}

/** What the lines of a file say, in order, once a name is another one. */
function linesRenamed(definitions: readonly ThemeDefinition[], renaming: Renaming): string {
  const places = placesOfName(definitions, renaming);
  const renamed = (text: string, starts: readonly number[]): string => applyTextEdits(text, starts.map((from) => ({ from, to: from + renaming.name.length, insert: renaming.to })));
  return linesOf(
    definitions.map((definition) => {
      const from = places.get(definition.key);
      return { ...definition, key: renamed(definition.key, from === undefined ? [] : [from]), text: renamed(definition.text, referencesIn(definition.text, places)) };
    }),
  );
}

function linesOf(definitions: readonly ThemeDefinition[]): string {
  return JSON.stringify(definitions.map(({ key, text, replacedBy }) => [key, text, replacedBy === undefined]));
}

/** Whether a file says the same as before with one name changed. */
function holdsRenamed(source: ThemeSource, after: string, renaming: Renaming, text: string): boolean {
  const result = readThemeSource(after);
  const rest = ({ families, mergesFamilies, declaresFamilies, parents, definitions }: ThemeSource, file: string): string => JSON.stringify([families, mergesFamilies, declaresFamilies, parents, commentsOf(file, definitions).map(({ from, to }) => file.slice(from, to))]);
  return result.problem === undefined && linesRenamed(source.definitions, renaming) === linesOf(result.definitions) && rest(source, text) === rest(result, after);
}

/** Whether a definition is a name with nothing in it, which becomes the heading of a new setting. */
function isHeadingOf(definition: ThemeDefinition, keys: ReadonlySet<string>): boolean {
  return definition.text === '' && [...keys].some((key) => key.startsWith(`${definition.key}_`));
}

/** What a value comes to, with all its blank lines. Whether the last line of a text has an end depends on whether the file goes on. */
const meaningOf = ({ value }: ThemeDefinition): string => JSON.stringify(value, (_, part: unknown) => (typeof part === 'string' ? part.replace(/\n$/, '') : part));

/** Everything in a file that a change must leave as it is, in the order of the file. */
function untouched(text: string, source: ThemeSource, { keys, font, dropsFonts = false }: Expected): string {
  const definitions = source.definitions.filter((definition) => !keys.has(definition.key) && !isHeadingOf(definition, keys));
  const isExtendsChange = keys.has(PARENTS_KEY);
  return JSON.stringify([
    definitions.map((definition) => [definition.key, definition.path, definition.text.trimEnd(), meaningOf(definition), definition.replacedBy === undefined]),
    dropsFonts ? [] : source.families.filter(({ name }) => name !== font?.name),
    font === undefined && !dropsFonts && [source.declaresFamilies, source.mergesFamilies],
    isExtendsChange ? [] : source.parents,
    commentsOf(text, source.definitions).map(({ from, to }) => text.slice(from, to)).toSorted(),
  ]);
}

/** Whether the changes do what was asked and nothing else. */
function holds(text: string, source: ThemeSource, expected: Expected): boolean {
  const after = applyTextEdits(text, expected.edits);
  if (expected.renaming !== undefined) return holdsRenamed(source, after, expected.renaming, text);
  const result = readThemeSource(after);
  if (result.problem !== undefined || untouched(text, source, expected) !== untouched(after, result, expected)) return false;
  const { value, font } = expected;
  if (font !== undefined && (result.mergesFamilies !== font.merges || !result.families.some((family) => family.name === font.name && hasFiles(family, font)))) return false;
  const changed = result.definitions.filter((definition) => expected.keys.has(definition.key) && isInEffect(definition));
  if (value === undefined) return changed.length === 0;
  const settled = font === undefined ? changed : changed.filter(({ key }) => key === value.key);
  return settled.length === 1 && settled[0].key === value.key && sameValue(settled[0].value, value.is);
}

/** Whether a theme uses a font that its own catalogue lacks, so that it needs those it inherits. */
function usesInheritedFont({ families }: ThemeSource, settings: ReadonlyMap<string, EffectiveSetting>): boolean {
  const names = new Set(families.map(({ name }) => name));
  return [...settings.values()].some(
    ({ fact, value }) => typeof value === 'string' && fact.forms.some(({ kind }) => kind === 'font') && !names.has(value) && !BUILT_IN_FONTS.has(value),
  );
}

/** Plan changes one after the other, each for the text that those before it leave, as changes to the text as it was. */
function inOrder(text: string, steps: ReadonlyArray<(now: string) => ThemeEditPlan>): ThemeEditPlan {
  let now = text;
  let all = ChangeSet.empty(text.length);
  for (const step of steps) {
    const planned = step(now);
    if ('refused' in planned) return planned;
    all = all.compose(ChangeSet.of(planned.edits.map(({ from, to, insert }) => ({ from, to, insert })), now.length, LINE_END));
    now = applyTextEdits(now, planned.edits);
  }
  const edits: TextEdit[] = [];
  all.iterChanges((from, to, _fromNow, _toNow, inserted) => edits.push({ from, to, insert: inserted.toString() }));
  return { edits };
}

/** Plan a setting together with the font it names. */
function planFont(text: string, source: ThemeSource, { key, font, seen }: Extract<ThemeEdit, { font: DeclaredFont }>, context: Required<ThemeEditContext>): Planned {
  const { facts, settings, families } = context;
  const setting = targetOf(key, facts);
  if (setting === undefined) return { refused: { reason: 'unknown-setting' } };
  const available = [...source.families, ...families];
  const same = available.find((family) => hasFiles(family, font));
  const planner = new Planner(text, source, facts, settings);
  const refusal = planner.refusedNewer(setting, same?.name ?? font.name, seen);
  if (refusal !== undefined) return refusal;
  if (same !== undefined) return planner.write(setting, same.name);

  // One of its fonts could have the same name.
  if (lacksParents(settings)) return PARENT_UNKNOWN;
  const name = distinctName(font.name, [...available.map((family) => family.name), ...BUILT_IN_FONTS]);
  const needsMerge = !source.mergesFamilies && (source.families.length === 0 || usesInheritedFont(source, settings));
  const changes: ReadonlyArray<readonly [Target, ThemeValue]> = [
    ...(needsMerge ? [[FONT_MERGE, true] as const] : []),
    ...FACE_STYLES.map((style) => [targetNamed(FONT_CATALOGUE, name, `.${STYLE_KEYS[style]}`), font.paths[style]] as const),
    [setting, name],
  ];
  const planned = inOrder(
    text,
    changes.map(([target, value]) => (now) => new Planner(now, readThemeSource(now, facts), facts, settings).write(target, value)),
  );
  if ('refused' in planned) return planned;
  return {
    edits: planned.edits,
    keys: new Set(changes.map(([{ flat }]) => flat)),
    value: { key: setting.flat, is: name },
    font: { name, paths: font.paths, merges: source.mergesFamilies || needsMerge },
  };
}

/** The value that the themes a theme extends give a setting, to write it into the file. */
function valueOfParents(setting: EffectiveSetting | undefined): ThemeValue | undefined {
  const { value, origin } = (setting?.state === 'inherited' ? setting : setting?.inherited) ?? {};
  const given = origin !== undefined && 'theme' in origin ? themeValueOf(value) : undefined;
  return given === undefined || given === null ? undefined : roundedToWrite(given);
}

/**
 * The renderer takes an icon from the last theme that says anything about it, and nothing of the same icon
 * from the themes before. So the first value of an icon brings along those it would lose, and one that is
 * reset beside others is written as the parent has it.
 */
function withWholeIcon(edit: ThemeEdit, source: ThemeSource, { facts, settings }: Required<ThemeEditContext>): readonly ThemeEdit[] | Refusal {
  const written = new Set(source.definitions.filter((definition) => isInEffect(definition)).map(({ key }) => key));
  const partsOfIcon = (key: string): readonly string[] => {
    const { fact, family } = findSetting(key, facts) ?? {};
    if (fact?.key.startsWith(ICON) !== true || family === undefined) return [];
    return facts.filter((other) => other.key.startsWith(ICON)).map((other) => other.key.replace(NAME, family.replaceAll('-', '_')));
  };
  if (edit.kind === 'set-value') {
    const parts = partsOfIcon(edit.key);
    if (parts.length === 0 || parts.some((part) => written.has(flattened(part)))) return [edit];
    if (lacksParents(settings)) return PARENT_UNKNOWN;
    const others = parts.filter((part) => flattened(part) !== flattened(edit.key));
    const kept = others.flatMap((key): ThemeEdit[] => {
      const value = valueOfParents(settings.get(key));
      return value === undefined ? [] : [{ kind: 'set-value', key, value }];
    });
    return [...kept, edit];
  }
  if (edit.kind !== 'reset') return [edit];

  const asked = new Set(edit.keys.map((key) => flattened(key)));
  const back: ThemeEdit[] = [];
  const keys: string[] = [];
  for (const key of edit.keys) {
    const staysBesideOthers = partsOfIcon(key).some((part) => written.has(flattened(part)) && !asked.has(flattened(part)));
    if (staysBesideOthers && lacksParents(settings)) return PARENT_UNKNOWN;
    const setting = settings.get(key);
    const value = staysBesideOthers ? valueOfParents(setting) : undefined;
    if (value === undefined) {
      keys.push(key);
      continue;
    }
    if (setting?.equalsInherited === true) return { refused: { reason: 'icon' } };
    back.push({ kind: 'set-value', key, value });
  }
  return keys.length === 0 ? back : [...back, { kind: 'reset', keys }];
}

/** The settings and fonts of a theme that is based on the default theme and has nothing of its own. */
function contextOfDefault(text: string, facts: readonly SettingFact[]): Required<ThemeEditContext> {
  const chain = projectThemeChain('', text, {});
  return { facts, settings: effectiveSettings({ source: readThemeSource(text, facts), chain, facts }), families: resolveThemeChain(chain).result.fontFamilies };
}

/** Plan one change, and make sure that it does nothing else. */
function planOne(text: string, edit: ThemeEdit, context: Required<ThemeEditContext>): ThemeEditPlan {
  const { facts, settings } = context;
  const source = readThemeSource(text, facts);
  const planned = edit.kind === 'use-project-font' ? planFont(text, source, edit, context) : new Planner(text, source, facts, settings).plan(edit);
  if ('refused' in planned) return planned;
  if (planned.edits.length > 0 && !holds(text, source, planned)) return { refused: { reason: 'other-changes' } };
  return { edits: planned.edits };
}

/** The changes that put something into a file. */
const SETS_VALUE: ReadonlySet<ThemeEdit['kind']> = new Set(['set-value', 'set-part', 'use-project-font']);

/**
 * Plan a change to a theme file. The first value in an empty file comes with the default theme to base it on.
 *
 * @param text - The file as it is now.
 * @param edit - What to change.
 * @param context - The settings there are and what they come to. A change of one part of a value that the
 *   file does not set, and a reset, need the latter.
 * @returns The changes to the text, or the reason that there are none.
 */
export function planThemeEdit(text: string, edit: ThemeEdit, context: ThemeEditContext = {}): ThemeEditPlan {
  const { facts = themeSettingFacts(), settings = new Map<string, EffectiveSetting>(), families = [] } = context;
  const known = { facts, settings, families };
  const source = readThemeSource(text, facts);
  if (source.problem !== undefined) return { refused: { reason: 'unreadable' } };
  // A theme that is based on nothing has no fonts and hardly a look, which nobody wants who sets one value.
  if (SETS_VALUE.has(edit.kind) && source.definitions.length === 0 && source.blocks.length === 0) {
    return inOrder(text, [(now) => planOne(now, { kind: 'set-parents', parents: [DEFAULT_PARENT] }, known), (now) => planThemeEdit(now, edit, contextOfDefault(now, facts))]);
  }
  const steps = withWholeIcon(edit, source, known);
  if ('refused' in steps) return steps;
  return steps.length === 1 ? planOne(text, steps[0], known) : inOrder(text, steps.map((step) => (now) => planOne(now, step, known)));
}
