/** What defines a name, and what a reference leads to, among the symbols of a project. */
import type { ProjectSymbol, Reference } from './types';

/**
 * Finds the titles and anchors that define the ids of a file. The id of an anchor above a title is that of the title as
 * well, and counts once.
 *
 * @param symbols - The file's symbols.
 * @returns The anchors, and the titles without one of their name.
 */
export function definitionSymbols(symbols: ProjectSymbol[]): ProjectSymbol[] {
  const anchors = new Set(symbols.filter(({ kind }) => kind === 'anchor').map(({ name }) => name));
  return symbols.filter(({ kind, name }) => kind === 'anchor' || (kind === 'section' && !anchors.has(name)));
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
