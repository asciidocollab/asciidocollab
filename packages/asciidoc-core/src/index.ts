/**
 * @file `@asciidocollab/asciidoc-core` — the zero-dependency single source of truth for the AsciiDoc
 * preprocessor + structural rules that BOTH the server (`@asciidocollab/domain`) and the in-browser
 * editor (`apps/web`) must apply identically: the block reader, which knows what every line of a document is,
 * the include assembly in front of a renderer, and the shared structural types.
 * Living in a leaf package both sides import is what keeps the editor and the server from drifting
 * apart (the mirror they previously maintained by hand).
 */
export type { TextRange, Reference, ProjectSymbol, Diagnostic } from './types';
export { substitutePathAttributes, builtInCharacterAttribute } from './attribute-substitution';
export { joinLines, restoreLineEndings, usualLineEnding, withUnixLineEndings, type LineEnding } from './line-endings';
export { isValidNewName, type RenamableSymbolKind } from './name-validation';
export {
  referenceTargetFor,
  referenceFormOf,
  unreferenceableNameReason,
  type ReferenceForm,
  type ReferenceTargetResult,
} from './reference-target';
export { RENDER_INTRINSIC_ATTRIBUTES, PDF_RENDER_INTRINSIC_ATTRIBUTES, renderGatingAttributes, apiAttributeSeed, gatingScope } from './render-intrinsics';
export { readsAsUri, startsLikeUriScheme } from './uri-target';
export { attributesAtLines, type AttributesAtLine } from './attributes-at-lines';
export { mermaidSettings, renderedLines, type MermaidBlock, type MermaidSettings } from './mermaid-settings';
export { readMermaidConfig } from './mermaid-config';
export { countsOnlyInHeader, hasMeaningOfItsOwn } from './known-attributes';
export { isThemeFilePath, themeFilePaths, THEME_FILENAME_CONVENTION } from './theme-file';
export { singleLineConditional } from './conditional-regions';
export { markedTitleAt, setextTitleLevel } from './titles';
export { definitionSymbols, resolveReference } from './symbols';
// The reader that walks a document block by block as Asciidoctor does.
export * from './reader';
// The environment-agnostic include-assembly primitive (I/O + sandbox path policy injected) shared by
// every rendering path so include semantics never drift between them.
export * from './assembly';
// The PDF converter-extension shape + ordering rule. Here rather than in `shared` because the
// renderer is bundled into a Web Worker and may not pull the domain ring in for a few interfaces;
// `shared` re-exports these alongside the manifest validation that needs a schema library.
export {
  orderPdfExtensions,
  compareExtensionIds,
  type PdfExtensionOrigin,
  type PdfExtensionManifest,
  type PdfExtensionThemeKey,
  type PdfExtensionThemeValueKind,
  type PdfExtensionCatalogueEntry,
} from './pdf-extensions';
