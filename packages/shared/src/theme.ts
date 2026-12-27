/**
 * @file The package's second entry point, `@asciidocollab/shared/theme`: everything about PDF themes.
 *
 * It is apart from the main entry point because of its size. The main one is a CommonJS barrel that
 * every page of the web app loads, and a bundler cannot leave out the parts of it a page does not use.
 * Only the theme editor and the print preview need this code, so only they should load it.
 */

// The theme-setting catalogue driving completion, inline widgets and validation in the theme editor.
// Structure is GENERATED from the vendored gem; prose is hand-maintained and merged in.
export {
  THEME_SETTINGS,
  THEME_CATEGORIES,
  themeSetting,
  themeSettingsFor,
  isKnownThemeKey,
  isPlausibleThemeKey,
  canonicalThemeKey,
} from './render-config/theme-catalogue';
export { extensionThemeSettings } from './render-config/extension-theme-keys';
export { THEME_DESCRIPTOR_GEM_VERSION } from './render-config/theme-descriptors.generated';
export type { ThemeSettingDescriptor, ThemeValueKind, GeneratedThemeDescriptor } from './render-config/theme-descriptor-types';
// A verbatim copy of the gem's default theme, the starting point a newly created theme is seeded from.
export { DEFAULT_THEME_YAML, DEFAULT_THEME_GEM_VERSION } from './render-config/default-theme.generated';
export * from './print-appearance';
