/**
 * @file What a change to a theme file would make different in the PDF, worked out before it is made.
 */
import { effectiveSettings, judgeValue, readThemeSource, resolveThemeChain, type EffectiveSetting, type SettingFact, type ThemeChain, type ThemeFontFamily } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { planThemeEdit, type ThemeEdit, type ThemeEditContext, type ThemeEditRefusal } from './plan-theme-edit';
import { isDropped } from './parent-themes';
import { settingGroups } from './setting-lists';
import { valueLabel, type Settings } from './setting-origin';
import { applyTextEdits } from './theme-text';

/** A theme file among the files of its project. */
export interface ThemeInProject extends ThemeEditContext {
  /** What the file says. */
  readonly text: string;
  /** Its project path. */
  readonly path: string;
  /** The project files held at present, by project path. */
  readonly files: Readonly<Record<string, string>>;
  /** Every setting, with those of the enabled extensions. */
  readonly facts: readonly SettingFact[];
}

/** A value that would be another one. */
export interface ChangedValue {
  /** The dotted name of the setting. */
  readonly key: string;
  /** The setting on the side that has it, for its name. */
  readonly setting: EffectiveSetting;
  /** The value at present. */
  readonly before: ValueLook;
  /** The value after the change. */
  readonly after: ValueLook;
}

/** A value as members read it. */
export interface ValueLook {
  /** Such as "12 pt" or "Centre". */
  readonly label: string;
  /** What the renderer has, for a colour to be painted. */
  readonly value: unknown;
  /** Whether the PDF would not accept it. */
  readonly isWrong: boolean;
}

/** What a change comes to. */
export interface ThemeChangePreview {
  /** The values that would differ, in the order of the document. */
  readonly changes: readonly ChangedValue[];
  /** Whether some text gets another font although no value says so: from another file with the same name, or for characters that a font lacks. */
  readonly otherFonts: boolean;
  /** Every font that the theme would declare, itself or through its parents. The PDF loads them all, used or not. */
  readonly families: readonly ThemeFontFamily[];
  /** The theme with those it would extend. */
  readonly chain: ThemeChain;
}

/** What the renderer uses when it cannot use a theme. */
const WITHOUT_THEME = 'extends: default\n';

/** Neither has a look of its own: what they give the theme is in the other settings. */
const WITHOUT_LOOK: ReadonlySet<string> = new Set(['font.catalog', 'font.fallbacks']);

const NOTHING: ValueLook = { label: 'Not set', value: undefined, isWrong: false };

/** A theme as the PDF has it. */
interface UsedTheme {
  readonly settings: Settings;
  /** The theme itself, also when it cannot be used. */
  readonly chain: ThemeChain;
  readonly fonts: ReadonlySet<string>;
  readonly families: readonly ThemeFontFamily[];
  /** The files of the fonts by the names in use, and the names of those for characters that others lack. */
  readonly drawnWith: string;
}

function lookOf(key: string, { settings, fonts }: UsedTheme): ValueLook {
  const setting = settings.get(key);
  if (setting === undefined) return NOTHING;
  // A value from a parent can be as wrong as one of this theme. What the renderer fills in is right by nature.
  const isFromTheme = setting.origin !== undefined && !('renderer' in setting.origin);
  const isWrong = isFromTheme && judgeValue(setting.fact, setting.value, { fonts }).state === 'not-accepted';
  return { label: valueLabel(key, setting, setting.value), value: setting.value, isWrong };
}

/** The settings of a theme in the PDF, which are those of the default theme when it cannot be used. */
function usedTheme({ path, files: projectFiles, facts }: ThemeInProject, text: string): UsedTheme {
  const chain = projectThemeChain(path, text, projectFiles);
  const [read, used] = isDropped(chain) ? [WITHOUT_THEME, projectThemeChain(path, WITHOUT_THEME, {})] : [text, chain];
  const settings = effectiveSettings({ source: readThemeSource(read, facts), chain: used, facts });
  const { fontFamilies, fontFallbacks } = resolveThemeChain(used).result;
  const inUse: ReadonlySet<unknown> = new Set([...fontFallbacks, ...[...settings].flatMap(([key, { value }]) => (WITHOUT_LOOK.has(key) ? [] : [value]))]);
  const files = fontFamilies.filter(({ name }) => inUse.has(name)).map(({ name, styles }) => [name, Object.entries(styles).toSorted(([a], [b]) => a.localeCompare(b))] as const);
  return {
    chain,
    settings,
    fonts: new Set(fontFamilies.map(({ name }) => name)),
    families: fontFamilies,
    drawnWith: JSON.stringify([fontFallbacks, files.toSorted(([a], [b]) => a.localeCompare(b))]),
  };
}

/**
 * Work out what a change would make different, such as another parent or values that follow it again.
 *
 * @param theme - The file and what is around it.
 * @param edit - What would be done to the file.
 * @returns The values that differ, or the reason why the change cannot be made.
 */
export function previewThemeChange(theme: ThemeInProject, edit: ThemeEdit): ThemeChangePreview | { readonly refused: ThemeEditRefusal } {
  const plan = planThemeEdit(theme.text, edit, theme);
  if ('refused' in plan) return plan;
  const before = usedTheme(theme, theme.text);
  const after = usedTheme(theme, applyTextEdits(theme.text, plan.edits));
  // After comes first, so that a setting that both have is named as it will be.
  const all = settingGroups(new Map([...before.settings, ...after.settings]));
  const changes = all.flatMap(({ entries }) =>
    entries.flatMap(({ key, setting }): ChangedValue[] => {
      if (WITHOUT_LOOK.has(key)) return [];
      const change = { key, setting, before: lookOf(key, before), after: lookOf(key, after) };
      return change.before.label === change.after.label && change.before.isWrong === change.after.isWrong ? [] : [change];
    }),
  );
  return { changes, otherFonts: before.drawnWith !== after.drawnWith, families: after.families, chain: after.chain };
}
