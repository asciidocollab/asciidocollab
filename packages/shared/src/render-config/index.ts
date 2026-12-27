/**
 * @file Barrel for the project-level render-configuration model, validation, and resolver.
 *
 * What is known about theme settings lives in this folder too, but is exported from `../theme.ts`.
 */

export {
  renderConfigSchema,
  normalizeRenderConfig,
  safeNormalizeRenderConfig,
  PINNED_ATTRIBUTE_KEYS,
  PDF_PAGE_SIZES,
  EMPTY_RENDER_CONFIG,
  HTML_EXPORT_PACKAGINGS,
  HTML_EXPORT_STYLES,
  htmlExportStyleFor,
  HTML_EXPORT_THEMES,
  DEFAULT_HTML_EXPORT_PACKAGING,
  DEFAULT_HTML_EXPORT_THEME,
  type RenderConfig,
  type HtmlExportPackaging,
  type HtmlExportStyle,
  type HtmlExportTheme,
} from './config';
// The theme-recognition rule itself lives in the zero-dependency `asciidoc-core` leaf, because the
// server ring needs it too and `domain` may not import outward into this package. Re-exported here so
// render-config consumers reach it alongside the settings it governs.
export { isThemeFilePath, resolveThemePath, themeFilePaths, THEME_FILENAME_CONVENTION } from '@asciidocollab/asciidoc-core';
export {
  resolveRenderAttributes,
  stripSoftDefault,
  SOFT_DEFAULT_SUFFIX,
  RENDER_OPTION_CATALOG,
  type ResolvedRenderConfig,
} from './resolve';
