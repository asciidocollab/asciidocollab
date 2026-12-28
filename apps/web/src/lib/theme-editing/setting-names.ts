/**
 * @file The names that members give to roles and to kinds of admonitions.
 */
import { ADMONITION_TYPES, findSetting, SETTING_FAMILIES, type EffectiveSetting, type FoundSetting, type SettingFact, type SettingGroupId, type ThemeDefinition, type ThemeSource } from '@asciidocollab/shared/theme';

/** What a chosen name can be for. */
export type NameFamily = 'role' | 'admonition';

/** The groups of the document that have such names, and the part of the group that they are. */
export const NAME_GROUPS: Readonly<Partial<Record<SettingGroupId, { readonly family: NameFamily; readonly part?: string }>>> = {
  roles: { family: 'role' },
  admonitions: { family: 'admonition', part: 'One kind' },
};

/** What the settings of each start with, as the renderer stores them. */
const PREFIXES: Readonly<Record<NameFamily, readonly string[]>> = { role: prefixesOf('role'), admonition: prefixesOf('admonition') };

/** The kinds of admonition that every document has, whatever the theme says. */
const USUAL_KINDS: readonly string[] = ADMONITION_TYPES.toSorted();

function prefixesOf(id: NameFamily): readonly string[] {
  return SETTING_FAMILIES.filter((family) => family.id === id).flatMap(({ prefixes }) => prefixes.map((prefix) => prefix.replaceAll('.', '_')));
}

/** A name that a setting belongs to. */
export interface PlacedName {
  /** The name, as the renderer stores it. */
  readonly name: string;
  /** Where it begins in the setting's stored key, and in its names as written with one sign between them. */
  readonly from: number;
}

/**
 * Tell what a setting's chosen name is for.
 *
 * @param fact - The setting.
 * @returns Roles or admonitions, or `undefined` for a setting without a chosen name.
 */
export function familyOf({ key }: Pick<SettingFact, 'key'>): NameFamily | undefined {
  if (!key.includes('<name>')) return undefined;
  if (key.startsWith('role.')) return 'role';
  return key.startsWith('admonition.') ? 'admonition' : undefined;
}

/**
 * Find the role or the kind of admonition that a line of a file is about.
 *
 * @param definition - The line.
 * @param family - Which of the two.
 * @returns The name, or `undefined` when it is about something else.
 */
export function nameIn({ key, path, text }: Pick<ThemeDefinition, 'key' | 'path' | 'text'>, family: NameFamily): PlacedName | undefined {
  const prefix = PREFIXES[family].find((candidate) => key.startsWith(candidate) && key.length > candidate.length);
  if (prefix === undefined) return undefined;
  const named = (length: number): PlacedName => ({ name: key.slice(prefix.length, prefix.length + length), from: prefix.length });
  const found = findSetting(path.join('.'));
  if (found !== undefined) return found.family === undefined ? undefined : named(found.family.length);
  // A setting that nobody knows belongs to the block it is in, and so does the name of an empty block.
  let from = 0;
  for (const [index, segment] of path.entries()) {
    if (from === prefix.length) return index < path.length - 1 || text === '' ? named(segment.length) : undefined;
    from += segment.length + 1;
  }
  return undefined;
}

/**
 * Tell how the renderer stores the name in a setting that is known.
 *
 * It keeps the hyphens of a role only when the role has a line of its own under `role`. In a name that is one
 * word from `role` on, and in every kind of admonition, it makes them underscores.
 *
 * @param definition - The line.
 * @param found - The setting that the line sets.
 * @returns The name, or `undefined` for a setting without one.
 */
export function storedName({ key }: Pick<ThemeDefinition, 'key'>, { fact, family }: FoundSetting): string | undefined {
  if (family === undefined) return undefined;
  const from = fact.key.indexOf('<name>');
  return key.slice(from, from + family.length);
}

/** The names of a family that can be chosen, each once and by name. */
export interface ThemeNames {
  /** Those that this theme sets. */
  readonly own: readonly string[];
  /** Those of `own` that would be there without this theme as well. */
  readonly kept: readonly string[];
  /** Those that only the themes it is based on set. */
  readonly inherited: readonly string[];
  /** Those that no theme sets and every document can use. */
  readonly usual: readonly string[];
}

/** Whether a theme this one is based on has something to do with a value. */
function isOfParent({ state, origin, inherited }: EffectiveSetting): boolean {
  const from = state === 'inherited' ? origin : inherited?.origin;
  return from !== undefined && 'theme' in from;
}

const sorted = (names: Iterable<string>): readonly string[] => [...names].toSorted((a, b) => a.localeCompare(b));

/**
 * List the roles or the kinds of admonitions.
 *
 * @param source - What the file says.
 * @param settings - The settings of the finished theme.
 * @param family - Which of the two.
 * @returns The names, by where they come from.
 */
export function themeNames(source: Pick<ThemeSource, 'definitions'>, settings: ReadonlyMap<string, EffectiveSetting>, family: NameFamily): ThemeNames {
  const own = new Set(source.definitions.flatMap((definition) => nameIn(definition, family)?.name ?? []));
  const all = new Set<string>();
  const ofParents = new Set(family === 'admonition' ? USUAL_KINDS : []);
  for (const setting of settings.values()) {
    if (setting.family === undefined || familyOf(setting.fact) !== family) continue;
    all.add(setting.family);
    if (isOfParent(setting)) ofParents.add(setting.family);
  }
  return {
    own: sorted(own),
    kept: sorted([...own].filter((name) => ofParents.has(name))),
    inherited: sorted([...all].filter((name) => !own.has(name))),
    usual: family === 'admonition' ? USUAL_KINDS.filter((name) => !own.has(name) && !all.has(name)) : [],
  };
}

/** What a setting is when nothing sets it. */
const NOT_SET = { state: 'inherited', ineffective: [], overriddenBy: [], usedBy: [], calculatedByParents: [] } as const;

/**
 * Get every setting that a role or a kind of admonition can have, also those that no theme sets.
 *
 * @param settings - The settings of the finished theme, which have only those that some theme sets.
 * @param facts - The renderer's settings, with those of the enabled extensions.
 * @param family - Whether it is a role or a kind of admonition.
 * @param name - What the author calls it.
 * @returns The settings by dotted name.
 */
export function settingsOfName(settings: ReadonlyMap<string, EffectiveSetting>, facts: readonly SettingFact[], family: NameFamily, name: string): ReadonlyMap<string, EffectiveSetting> {
  return new Map(
    facts
      .filter((fact) => familyOf(fact) === family)
      .map((fact) => {
        const key = fact.key.replace('<name>', name);
        return [key, settings.get(key) ?? { ...NOT_SET, flat: fact.key.split('<name>').map((part) => part.replaceAll(/[.-]/g, '_')).join(name), fact, family: name }];
      }),
  );
}
