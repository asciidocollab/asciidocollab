/**
 * What a file refers to and sets, found in its text alone: `extractReferences` finds every include, image and
 * `{attr}` use, `extractSymbols` every attribute it defines, and `resolveReference` matches a reference to a known
 * symbol. Titles, anchors and cross references are the reader's, which knows what the lines around them make of them.
 * The single copy shared by the server (@asciidocollab/domain) and the editor (apps/web).
 */
import type { ProjectSymbol, Reference } from '../types';
import { IMAGE_RE, ATTR_REF_RE, ATTR_DEF_RE } from './grammar';
import { verbatimRanges, rangesWithoutMarkup, directivelessRanges, literalInlineSpans, inlineSetsIn, isInRanges, rangeOf } from './text-ranges';
import { includeDirectives, attributeEntryValueRanges, attributeEntryLineRanges } from './document-order';

/**
 * Extract the references to files and attributes (include/image/attributeRef) from a file's content. Inside a listing,
 * literal or passthrough block only the include directives count, with the attributes they name.
 *
 * @param fileId - The file the references belong to.
 * @param content - The file's full text.
 * @returns The references, by kind and then in document order.
 */
export function extractReferences(fileId: string, content: string): Reference[] {
  const references: Reference[] = [];
  const verbatim = verbatimRanges(content);
  const includes = includeDirectives(content, verbatim, directivelessRanges(content, verbatim));
  const directives = includes.map(({ match }) => rangeOf(match));
  const unmarked = rangesWithoutMarkup(content);
  const skip = (match: RegExpExecArray) => isInRanges(match.index, unmarked);
  // Inline formulas and passthroughs substitute nothing, so an image or `{name}` inside one is
  // literal text, unless a `pass:` macro's subs read it. The include directive is a whole line, or all a
  // single-line conditional holds, and so never sits inside one.
  const spans = literalInlineSpans(content, [...unmarked, ...attributeEntryLineRanges(content)]);
  const literal = {
    attributes: spans.filter((span) => !span.live.includes('attributes')),
    macros: spans.filter((span) => !span.live.includes('macros')),
  };
  // A backslash escapes a macro or an attribute reference: Asciidoctor prints it literally.
  const escaped = (match: RegExpExecArray) => content[match.index - 1] === '\\';
  const skipInline = (match: RegExpExecArray, kind: keyof typeof literal) => skip(match) || isInRanges(match.index, literal[kind]);

  for (const { match } of includes) {
    references.push({ kind: 'include', target: match[1].trim(), fileId, range: rangeOf(match) });
  }
  for (const match of content.matchAll(IMAGE_RE)) {
    if (escaped(match) || skipInline(match, 'macros')) continue;
    references.push({ kind: 'image', target: match[1].trim(), fileId, range: rangeOf(match) });
  }
  for (const match of content.matchAll(ATTR_REF_RE)) {
    // Asciidoctor replaces the attributes of an include directive wherever it stands.
    const inInclude = isInRanges(match.index, directives);
    if ((!inInclude && skipInline(match, 'attributes')) || escaped(match)) continue;
    references.push({ kind: 'attributeRef', target: match[1], fileId, range: rangeOf(match) });
  }
  return references;
}

/**
 * Extract the attributes a file's content defines.
 *
 * @param fileId - The file the symbols belong to.
 * @param content - The file's full text.
 * @returns A symbol for each entry, then for each assignment in a text.
 */
export function extractSymbols(fileId: string, content: string): ProjectSymbol[] {
  const symbols: ProjectSymbol[] = [];
  const unmarked = rangesWithoutMarkup(content);
  // An entry in a listing or in the middle of a paragraph is text, and defines nothing.
  for (const { from, to } of attributeEntryLineRanges(content)) {
    const match = ATTR_DEF_RE.exec(content.slice(from, to));
    if (match === null || match[2] === '!') continue;
    symbols.push({ kind: 'attribute', name: match[1], fileId, range: { from, to: from + match[0].length } });
  }
  // Inline `{set:name:value}` assignments define an attribute exactly like a `:name:` entry, so they
  // surface as `attribute` symbols too — otherwise a `{set:}`-defined name would not be
  // recognized as known and `{name}` would resolve as unresolved. An inline unset (`{set:name!}`)
  // defines nothing, so it is skipped (group 2 undefined). A `{set:}` that is itself the VALUE TEXT of
  // a `:name: value` entry is not a real assignment (Asciidoctor only runs it if `{name}` is rendered),
  // so attribute-entry value spans are skipped too — otherwise a phantom symbol leaks.
  const attributeValueSpans = attributeEntryValueRanges(content);
  for (const match of inlineSetsIn(content)) {
    if (isInRanges(match.index, unmarked) || isInRanges(match.index, attributeValueSpans)) continue;
    if (match[2] !== undefined) symbols.push({ kind: 'attribute', name: match[1], fileId, range: rangeOf(match) });
  }
  return symbols;
}

/**
 * The definition symbols in a file for a rename/find family, collapsing the section/anchor
 * namespace overlap. Anchors and attributes are definitions of their own kind; a heading's
 * AUTO-generated section id is ALSO an anchor-family definition (it shares the xref/anchor
 * namespace), but a section whose id is already declared by an explicit `[[id]]`/`[#id]` anchor is
 * dropped — that anchor is the canonical declaration, so counting both would double-report one
 * logical id. This is the single authority for "what defines this name" so find-usages and rename
 * (and their collision guards) agree instead of each open-coding the rule.
 *
 * @param symbols - The file's symbols.
 * @param family - Restrict to the id/anchor family (`section`+`anchor`) or the attribute family;
 *   omit for both.
 * @returns The definition symbols, section-under-explicit-anchor duplicates removed.
 */
export function definitionSymbols(symbols: ProjectSymbol[], family?: 'anchor' | 'attribute'): ProjectSymbol[] {
  const wantAnchor = family === undefined || family === 'anchor';
  const wantAttribute = family === undefined || family === 'attribute';
  const explicitAnchorNames = new Set(symbols.filter((symbol) => symbol.kind === 'anchor').map((symbol) => symbol.name));
  return symbols.filter((symbol) => {
    if (symbol.kind === 'attribute') return wantAttribute;
    if (symbol.kind === 'anchor') return wantAnchor;
    // A section id is an anchor-family definition unless an explicit anchor already declares it.
    return wantAnchor && !explicitAnchorNames.has(symbol.name);
  });
}

/** Resolve a reference against the known symbols, or `'unresolved'`. */
export function resolveReference(reference: Reference, symbols: ProjectSymbol[]): ProjectSymbol | 'unresolved' {
  if (reference.kind === 'xref') {
    // Cross-file xrefs carry a `file.adoc#fragment` (or `#fragment`) target; match
    // against the fragment id, which is what the include tree's symbols are keyed by.
    const hashIndex = reference.target.indexOf('#');
    const target = hashIndex === -1 ? reference.target : reference.target.slice(hashIndex + 1);
    return symbols.find((symbol) => (symbol.kind === 'anchor' || symbol.kind === 'section') && symbol.name === target) ?? 'unresolved';
  }
  if (reference.kind === 'attributeRef') {
    // AsciiDoc attribute names are case-insensitive (Asciidoctor downcases them), so a
    // `{foo}` reference must resolve against a `:Foo:` definition.
    const target = reference.target.toLowerCase();
    return symbols.find((symbol) => symbol.kind === 'attribute' && symbol.name.toLowerCase() === target) ?? 'unresolved';
  }
  return 'unresolved';
}
