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

import {
  findSetting,
  judgeName,
  readThemeSource,
  themeReferences,
  themeSettingFacts,
  type EffectiveSetting,
  type NameProblem,
  type SettingFact,
  type ThemeDefinition,
  type ThemeSource,
  type ValueForm,
} from '@asciidocollab/shared/theme';
import { applyTextEdits, commentsOf, ThemeText, type TextEdit } from './theme-text';
import { movedText, sameValue, valueText, type ThemeValue } from './theme-value-text';

/** A change to a theme. Settings have their dotted names, such as `heading.h2-font-color`. */
export type ThemeEdit =
  | { readonly kind: 'set-value'; readonly key: string; readonly value: ThemeValue }
  /** One value of several, such as the left margin. The others stay as they are in the PDF. */
  | { readonly kind: 'set-part'; readonly key: string; readonly part: number; readonly value: ThemeValue }
  /** Let one value of several be what it would be without this theme. */
  | { readonly kind: 'reset-part'; readonly key: string; readonly part: number }
  /** Let settings be what they would be without this theme. */
  | { readonly kind: 'reset'; readonly keys: readonly string[] }
  /** Base the theme on other themes, given as the renderer expects their names. */
  | { readonly kind: 'set-parents'; readonly parents: readonly string[] };

/** Why a change is not made. */
export type ThemeEditRefusal =
  /** The file cannot be read as it is. */
  | { readonly reason: 'unreadable' }
  | { readonly reason: 'unknown-setting' }
  /** A name chosen for a role or an admonition that the PDF cannot use. */
  | { readonly reason: 'name'; readonly problem: NameProblem }
  /** A value that no theme file can hold. */
  | { readonly reason: 'value' }
  /** The place in the file is shared with others, so that changing it would change them too. */
  | { readonly reason: 'shared'; readonly line: number }
  /** Other settings of the file calculate with the value and would lose it. */
  | { readonly reason: 'used'; readonly lines: readonly number[] }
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
}

/** A setting as the file may have it. */
interface Target {
  /** The dotted name with the chosen name in it. */
  readonly dotted: string;
  /** The same text as the renderer stores it, so that places in one are places in the other. */
  readonly flat: string;
  readonly fact: SettingFact;
  /** The chosen name of a role or an admonition, and where it is in the two above. */
  readonly family?: { readonly name: string; readonly from: number; readonly to: number };
}

/** What a finished change must have done. */
interface Expected {
  readonly edits: readonly TextEdit[];
  /** The settings that may differ. */
  readonly keys: ReadonlySet<string>;
  /** Which value a setting must have. */
  readonly value?: { readonly key: string; readonly is: unknown };
  /** An empty setting that becomes the heading of the new one. */
  readonly heading?: ThemeDefinition;
}

const NAME = '<name>';
const RECT_PARTS = 4;
const PARENTS_KEY = 'extends';

type Refusal = Extract<ThemeEditPlan, { refused: ThemeEditRefusal }>;
type Planned = Expected | Refusal;

const NOTHING_TO_DO: Expected = { edits: [], keys: new Set() };
const NO_SUCH_VALUE: Refusal = { refused: { reason: 'value' } };

const isInEffect = ({ replacedBy }: ThemeDefinition): boolean => replacedBy === undefined;
const flattened = (dotted: string): string => dotted.replaceAll(/[.-]/g, '_');

/** Find a setting by its dotted name. */
function targetOf(key: string, facts: readonly SettingFact[]): Target | undefined {
  const found = findSetting(key, facts);
  if (found === undefined) return undefined;
  const { fact, family } = found;
  const [before, after] = fact.key.split(NAME);
  if (family === undefined || after === undefined) return { dotted: fact.key, flat: flattened(fact.key), fact };
  return {
    dotted: before + family + after,
    flat: flattened(before) + family + flattened(after),
    fact,
    family: { name: family, from: before.length, to: before.length + family.length },
  };
}

/** The names of the parts of a value that has several, and what each part is. */
function partsOf({ forms }: SettingFact): { readonly names: readonly string[]; readonly of?: ValueForm } | undefined {
  for (const form of forms) {
    if (form.kind === 'sides') return { names: form.order, of: form.of };
    if (form.kind === 'pair' || (form.kind === 'list' && form.names !== undefined)) return { names: form.names ?? [] };
  }
  return undefined;
}

/** Repeat the values of a short list for the parts it leaves out, as the renderer does. */
function expanded<Item>(items: readonly Item[], length: number): readonly Item[] {
  if (items.length >= length) return items;
  const [first, second = first, third = first] = items;
  return length === RECT_PARTS ? [first, second, third, second] : [first, second];
}

/** A value as one item for each value in it. A colour written as a list of numbers is one value. */
function itemsOf(value: ThemeValue, of: ValueForm | undefined): readonly ThemeValue[] {
  if (typeof value !== 'object' || value === null) return [value];
  const isColour = of?.kind === 'colour' && value.length > 2 && value.every((part) => typeof part === 'number');
  return isColour ? [value] : value;
}

/** What stands for a part that nothing sets. */
const nothingFor = (of: ValueForm | undefined): ThemeValue => (of?.kind === 'length' || of?.kind === 'number' ? 0 : null);

function isThemeValue(value: unknown): value is ThemeValue {
  return value === null || ['string', 'number', 'boolean'].includes(typeof value) || (Array.isArray(value) && value.every((part) => isThemeValue(part)));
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

  plan(edit: ThemeEdit): Planned {
    if (edit.kind === 'set-parents') return this.setParents(edit.parents);
    const keys = edit.kind === 'reset' ? edit.keys : [edit.key];
    const targets = keys.flatMap((key) => targetOf(key, this.facts) ?? []);
    if (targets.length < keys.length) return { refused: { reason: 'unknown-setting' } };
    if (edit.kind === 'reset') return this.reset(targets);

    const [target] = targets;
    const definition = this.definitionOf(target.flat);
    if (definition?.indirect) return { refused: { reason: 'shared', line: definition.line } };
    if (edit.kind !== 'set-value') return this.setPart(target, definition, edit);
    return definition === undefined ? this.add(target, edit.value) : this.rewrite(definition, edit.value);
  }

  /** Make a value another one, and leave alone the parts of it that stay. */
  private rewrite(definition: ThemeDefinition, value: ThemeValue): Planned {
    const { key, value: old, parts, text } = definition;
    if (sameValue(old, value)) return NOTHING_TO_DO;
    if (typeof value !== 'object' || value === null || parts === undefined || !Array.isArray(old)) {
      const written = valueText(value, text);
      return written === undefined ? NO_SUCH_VALUE : this.changed(key, this.file.replaceValue(definition, written), value);
    }
    const texts = complete(value.map((part, index) => (index < parts.length && sameValue(old[index], part) ? parts[index].text.trimEnd() : valueText(part, parts[index]?.text))));
    return texts === undefined ? NO_SUCH_VALUE : this.changed(key, this.file.replaceParts(definition, texts), value);
  }

  private setPart(target: Target, definition: ThemeDefinition | undefined, edit: Extract<ThemeEdit, { part: number }>): Planned {
    const { names, of } = partsOf(target.fact) ?? { names: [] };
    if (!Object.hasOwn(names, edit.part)) return NO_SUCH_VALUE;
    const setting = this.settings.get(target.dotted);
    const partsIn = (value: unknown): readonly ThemeValue[] => expanded(itemsOf(isThemeValue(value) ? value : nothingFor(of), of), names.length);
    const value = edit.kind === 'set-part' ? edit.value : partsIn(setting?.inherited?.value)[edit.part];
    if (definition === undefined) return this.add(target, partsIn(setting?.value).with(edit.part, value));

    const old = partsIn(definition.value);
    if (sameValue(old[edit.part], value)) return NOTHING_TO_DO;
    const values = old.with(edit.part, value);
    // A single value is repeated as the member wrote it, such as `$base_font_size`.
    const isList = Array.isArray(definition.value) && definition.parts?.length === itemsOf(definition.value, of).length;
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

  /** Put a setting under the innermost heading that the file has for it. */
  private add({ dotted, flat, fact, family }: Target, value: ThemeValue): Planned {
    const isPartOfName = (length: number): boolean => family !== undefined && length >= family.from && length < family.to;
    const heading = [...this.source.blocks, ...this.source.definitions.filter(({ text }) => text === '')]
      .filter(({ key, replacedBy }) => replacedBy === undefined && flat.startsWith(`${key}_`) && !isPartOfName(key.length))
      .toSorted((a, b) => b.key.length - a.key.length)
      .at(0);
    if (heading?.indirect) return { refused: { reason: 'shared', line: heading.line } };
    const from = heading === undefined ? 0 : heading.key.length + 1;
    if (family !== undefined && from <= family.from) {
      const problem = judgeName(fact.key.startsWith('role.') ? 'role' : 'admonition', family.name);
      if (problem !== undefined) return { refused: { reason: 'name', problem } };
    }
    const names = complete(this.namesOf(dotted, from, family?.from));
    const written = valueText(value);
    if (names === undefined || written === undefined) return NO_SUCH_VALUE;
    const expected = this.changed(flat, [this.file.add(heading, names, written)], value);
    return heading === undefined || 'flow' in heading ? expected : { ...expected, heading };
  }

  /** The names of a setting from a place in its dotted name on, with their words joined as in this file. */
  private namesOf(dotted: string, from: number, familyFrom: number | undefined): readonly (string | undefined)[] {
    const separator = this.file.separator();
    let next = from;
    return dotted.slice(from).split('.').map((name) => {
      const at = next;
      next += name.length + 1;
      // A word such as `no` is a good name for a role, and needs quotes to be one in a file.
      return at === familyFrom ? valueText(name) : name.replaceAll('-', separator);
    });
  }

  private reset(targets: readonly Target[]): Planned {
    const keys = new Set(targets.map(({ flat }) => flat));
    const removed = this.source.definitions.filter(({ key }) => keys.has(key));
    const shared = removed.find(({ indirect }) => indirect);
    if (shared !== undefined) return { refused: { reason: 'shared', line: shared.line } };
    const lost = new Set(targets.filter(({ dotted }) => !this.isSetByParent(dotted)).map(({ flat }) => flat));
    const users = this.source.definitions.filter((definition) => !keys.has(definition.key) && isInEffect(definition) && themeReferences(definition.value).some((name) => lost.has(name)));
    if (removed.length > 0 && users.length > 0) return { refused: { reason: 'used', lines: [...new Set(users.map(({ line }) => line))] } };
    return { edits: this.file.remove(removed), keys };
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

  /** Where the file sets the value that counts. */
  private definitionOf(flat: string): ThemeDefinition | undefined {
    return this.source.definitions.find((definition) => definition.key === flat && isInEffect(definition));
  }
}

/** Everything in a file that a change must leave as it is, in the order of the file. */
function untouched(text: string, source: ThemeSource, { keys, heading }: Expected): string {
  const definitions = source.definitions.filter((definition) => !keys.has(definition.key) && definition !== heading);
  const isExtendsChange = keys.has(PARENTS_KEY);
  return JSON.stringify([
    definitions.map(({ key, path, text: value, replacedBy }) => [key, path, value.trimEnd(), replacedBy === undefined]),
    source.families,
    source.mergesFamilies,
    isExtendsChange ? [] : source.parents,
    commentsOf(text).map(({ from, to }) => text.slice(from, to)).toSorted(),
  ]);
}

/** Whether the changes do what was asked and nothing else. */
function holds(text: string, source: ThemeSource, expected: Expected): boolean {
  const after = applyTextEdits(text, expected.edits);
  const result = readThemeSource(after);
  if (result.problem !== undefined || untouched(text, source, expected) !== untouched(after, result, expected)) return false;
  const changed = result.definitions.filter((definition) => expected.keys.has(definition.key) && isInEffect(definition));
  const { value } = expected;
  if (value === undefined) return changed.length === 0;
  return changed.length === 1 && changed[0].key === value.key && sameValue(changed[0].value, value.is);
}

/**
 * Plan a change to a theme file.
 *
 * @param text - The file as it is now.
 * @param edit - What to change.
 * @param context - The settings there are and what they come to. A change of one part of a value that the
 *   file does not set, and a reset, need the latter.
 * @returns The changes to the text, or the reason that there are none.
 */
export function planThemeEdit(text: string, edit: ThemeEdit, context: ThemeEditContext = {}): ThemeEditPlan {
  const source = readThemeSource(text, context.facts);
  if (source.problem !== undefined) return { refused: { reason: 'unreadable' } };
  const facts = context.facts ?? themeSettingFacts();
  const planned = new Planner(text, source, facts, context.settings ?? new Map()).plan(edit);
  if ('refused' in planned) return planned;
  if (planned.edits.length > 0 && !holds(text, source, planned)) return { refused: { reason: 'other-changes' } };
  return { edits: planned.edits };
}
