/**
 * @file The package's second entry point, `@asciidocollab/shared/theme`: everything about PDF themes.
 *
 * It is apart from the main entry point because of its size. The main one is a CommonJS barrel that
 * every page of the web app loads, and a bundler cannot leave out the parts of it a page does not use.
 * Only the theme editor and the print preview need this code, so only they should load it.
 */

// What every theme setting is called, accepts and falls back to: generated from the vendored gem and its
// documentation, with the names and descriptions people write.
export { canonicalThemeKey, extensionThemeSettings, findSetting, judgeKey, themeSettingFacts } from './render-config/theme-catalogue';
export type { FoundSetting, KeyJudgement } from './render-config/theme-catalogue';
export { judgeName, judgeValue, judgeWrittenValue } from './render-config/judge-theme-value';
export type { Judgement, JudgementContext, NameProblem, TakenNames } from './render-config/judge-theme-value';
export { SETTING_GROUPS, wordLabel } from './render-config/theme-labels';
export { SETTING_FAMILIES } from './render-config/setting-fact';
export type { InvalidOutcome, LengthUnit, SettingFact, SettingFamily, SettingGroup, SettingGroupId, ValueForm } from './render-config/setting-fact';
export { THEME_FACTS_GEM_VERSION } from './render-config/theme-facts.generated';
// A verbatim copy of the gem's default theme, the starting point a newly created theme is seeded from.
export { DEFAULT_THEME_YAML, DEFAULT_THEME_GEM_VERSION } from './render-config/default-theme.generated';
export * from './print-appearance';
