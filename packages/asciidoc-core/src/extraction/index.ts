/**
 * The attributes a file sets and uses, the files it names, and the include graph, for the server
 * (`@asciidocollab/domain`) and the editor (`apps/web`) alike. Titles, anchors and cross references come from
 * the block reader (`../reader`).
 *
 * This barrel is the module's public surface, re-exported from the package root (`@asciidocollab/
 * asciidoc-core`). The implementation is split by concern into sibling files; import from the package root,
 * not from the parts. The document-order attribute
 * engine (`document-order` + `attribute-scope`) is the single line-aware authority for attribute scope
 * (`resolveAttributeScope`, `resolveAttributeReferences`).
 */

export { setextTitleLevel, markedTitleAt } from './headings';
export { DELIMITER_LINE_RE, BLOCK_ATTRIBUTES_RE, VALUE_CONTINUATION_RE, keepsBlockAttributes } from './grammar';
// The anchor pattern and its id accessor, so the editor's cursor detection recognises exactly the
// anchors extraction does (a second copy had drifted: it knew no `[[[id,label]]]` or `[[id,reftext]]`).
export { ANCHOR_RE, anchorId } from './grammar';
// The verbatim/comment region scanner. Exported because "which characters are a code sample" is the
// same question for the editor's prose extraction as for reference/attribute extraction, and the
// grammar cannot answer it: a delimited block's body is modelled as flat raw lines, so a listing
// NESTED in an example/sidebar/quote block produces no node of its own.
export { verbatimRanges, literalInlineRanges } from './text-ranges';
export { attributeEntryLineRanges } from './document-order';
export { extractReferences, extractSymbols, resolveReference, definitionSymbols } from './references';
export {
  extractOwnAttributes,
  conditionalAttributePositions,
  resolveAttributeReferences,
  resolveAttributeScope,
  resolveRenderedAttributeScopesAt,
  resolveRenderedPositionsAt,
  withoutSkippedBlocks,
  type RenderedPosition,
  IncludedPartsCache,
  MAX_INCLUDED_EVENTS,
  type DocumentStartAttributes,
  type IncludedFileReader,
  type ResolvedAttributeReference,
} from './attribute-scope';
export {
  buildIncludeGraph,
  buildIncludeGraphWithInheritance,
  type IncludeGraphResult,
} from './include-graph';
export { MAX_INCLUDE_EXPANSIONS } from '../reader/include-selection';
