/**
 * @file Which settings the Design view lists, and where.
 */
import { groupBy } from '@asciidocollab/shared';
import { SETTING_GROUPS, type EffectiveSetting, type SettingFact, type SettingGroup } from '@asciidocollab/shared/theme';
import { NAME_GROUPS } from './setting-names';
import { isWritten, type Settings } from './setting-origin';
import { groupLabel } from './setting-text';

/** A setting with its dotted name. */
export interface NamedSetting {
  /** The dotted name, with the name of its role or admonition in it. */
  readonly key: string;
  /** What is known about it. */
  readonly setting: EffectiveSetting;
}

/** A part of the document with its settings. */
export interface SettingListGroup {
  /** The part of the document. */
  readonly group: SettingGroup;
  /** All its settings, in the order they are shown. */
  readonly entries: readonly NamedSetting[];
}

/** Which themes a theme is based on is said above the settings, and is not one of them. */
const PARENTS_KEY = 'extends';

/**
 * Sort the settings of a theme into the groups they are shown in.
 *
 * @param settings - The settings by dotted name.
 * @returns Every group that has any or that a name can be added to, in the order of the document.
 */
export function settingGroups(settings: Settings): readonly SettingListGroup[] {
  const byGroup = groupBy([...settings].flatMap(([key, setting]) => (key === PARENTS_KEY ? [] : [{ key, setting }])), ({ setting }) => setting.fact.group);
  return SETTING_GROUPS.flatMap((group) => {
    const entries = byGroup.get(group.id) ?? [];
    return entries.length === 0 && NAME_GROUPS[group.id] === undefined ? [] : [{ group, entries }];
  });
}

/**
 * Whether the theme changes something with a setting, or tries to. A value that is there anyway does not.
 *
 * @param entry - The setting.
 * @returns Whether the list of the theme's own settings has it.
 */
export function isChanged({ setting }: NamedSetting): boolean {
  return isWritten(setting) && setting.equalsInherited !== true;
}

/**
 * Whether a setting is about a part of its group, and the side of it that is chosen.
 *
 * @param fact - The setting.
 * @param part - The chosen part.
 * @param side - The chosen side, for a part that has sides.
 * @returns Whether it is shown for them. One that is about the whole group is shown apart from the parts.
 */
export function isInPart(fact: SettingFact, part: string, side: string | undefined): boolean {
  return fact.part === part && (fact.side === undefined || fact.side === side);
}

/**
 * Find the settings that take over the value of a general one, each for its own part of the group.
 *
 * @param entry - The general setting, such as the colour of all heading levels.
 * @param entries - The settings of its group.
 * @returns The same setting of every other part, or none when it is not a general one.
 */
export function partsFollowing({ key, setting: { fact } }: NamedSetting, entries: readonly NamedSetting[]): readonly NamedSetting[] {
  if (fact.part === undefined) return [];
  return entries.filter(({ setting: { fact: other } }) => other.part !== fact.part && other.side === fact.side && other.label === fact.label && other.fallsBackTo?.includes(key) === true);
}

const LEVEL = /^Level \d$/;

/**
 * Find the common settings of each level that no general one decides, such as the size of a heading: the
 * default theme gives every level its own, so the general one has no effect there.
 *
 * @param entries - The settings of a group.
 * @returns For each name, the setting of every level.
 */
export function settingsOfLevelsOnly(entries: readonly NamedSetting[]): readonly (readonly NamedSetting[])[] {
  const levels = entries.filter(({ setting: { fact } }) => fact.common && fact.part !== undefined && LEVEL.test(fact.part));
  const general = new Set(entries.flatMap(({ setting: { fact } }) => (fact.part === undefined || LEVEL.test(fact.part) ? [] : [fact.label])));
  return [...groupBy(levels, ({ setting }) => setting.fact.label)].flatMap(([label, found]) =>
    general.has(label) && !found.every(({ setting }) => setting.fact.defaultValue !== undefined) ? [] : [found],
  );
}

/**
 * Find settings by words, whichever way a member calls them.
 *
 * @param query - What was typed. Every word of it has to be somewhere in the group, part, name or description of a
 *   setting, or in its name in the file.
 * @returns Whether a setting is meant.
 */
export function settingSearch(query: string): (entry: NamedSetting) => boolean {
  const words = query.toLowerCase().split(/\s+/).filter((word) => word !== '');
  return ({ key, setting: { fact, family } }) => {
    const text = [groupLabel(fact), fact.part, fact.side, family, fact.section, fact.label, fact.description, fact.contributedBy, key, key.replaceAll(/[._-]/g, ' '), key.replaceAll(/[.-]/g, '_')].join('\n').toLowerCase();
    return words.every((word) => text.includes(word));
  };
}
