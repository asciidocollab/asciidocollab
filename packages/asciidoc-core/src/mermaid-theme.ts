/**
 * The theme a Mermaid block asks for, as in Asciidoctor Diagram: its own `theme` attribute, or else the
 * document's `:mermaid-theme:`. The preview and the PDF both ask here, so a diagram looks alike in both.
 */
import { substitutePathAttributes } from './attribute-substitution';
import { conditionalLineKind, ConditionalRegionStack, evaluateConditional, parseConditional } from './conditional-regions';
import { resolveRenderedAttributeScopesAt } from './extraction';

const DOCUMENT_ATTRIBUTE = 'mermaid-theme';

/** A Mermaid block of a document. */
export interface MermaidBlock {
  /** The 1-based line it starts at. */
  readonly line: number;
  /** The value of its `theme` attribute, with or without its quotes, if it has one. */
  readonly theme: string | undefined;
}

/** Reads or finds no file. */
function nothing(): null {
  return null;
}

/** The attributes in effect at each of these offsets of a document that starts with `start`. */
function scopesAt(content: string, offsets: readonly number[], start: ReadonlyMap<string, string>): ReadonlyArray<ReadonlyMap<string, string>> {
  // The includes are in place already; one that is left names a file that cannot be read.
  const includes = { fileId: '', readContent: nothing, resolveInclude: nothing, seedAttributes: start };
  return resolveRenderedAttributeScopesAt(content, offsets, { projectDefaults: start, includes });
}

/** The offset at which each line of a document starts. */
function lineStarts(lines: readonly string[]): number[] {
  let next = 0;
  return [0, ...lines.map((line) => (next += line.length + 1))];
}

/**
 * Reads the lines of a document as the renderer does: without the conditional directives, and without what
 * they exclude.
 *
 * @param content - The document, with its includes in place.
 * @param start - The attributes it starts with, the renderer's own among them.
 * @returns Each line in its place, or `undefined` for one that the renderer does not read.
 */
export function renderedLines(content: string, start: ReadonlyMap<string, string>): Array<string | undefined> {
  const lines = content.split('\n');
  const directives = [...lines.keys()].filter((index) => conditionalLineKind(lines[index]) !== null || parseConditional(lines[index]) !== null);
  if (directives.length === 0) return lines;

  const starts = lineStarts(lines);
  const scopes = scopesAt(content, directives.map((index) => starts[index]), start);
  const scopeOf = new Map(directives.map((index, position) => [index, scopes[position]]));
  const regions = new ConditionalRegionStack();
  return lines.map((line, index) => {
    const scope = scopeOf.get(index);
    if (scope === undefined) return regions.isActive() ? line : undefined;
    if (regions.applyLine(line, scope) !== null || !regions.isActive()) return undefined;
    // What is left holds its text itself: `ifdef::name[text]`.
    const condition = parseConditional(line);
    return condition !== null && evaluateConditional(condition, scope) ? line.slice(line.indexOf('[') + 1, line.lastIndexOf(']')) : undefined;
  });
}

/**
 * Finds the themes of a document's Mermaid blocks. The document is walked once at most, however many there are.
 *
 * @param content - The document, with its includes in place.
 * @param start - The attributes it starts with, the renderer's own among them: they decide its conditional regions.
 * @param blocks - Where each diagram is, and what it says about its theme.
 * @returns For each block the name of its theme as written, known or not, or `undefined` when nothing asks for one.
 */
export function mermaidThemes(
  content: string,
  start: ReadonlyMap<string, string>,
  blocks: readonly MermaidBlock[],
): Array<string | undefined> {
  const inDocument = content.toLowerCase().includes(DOCUMENT_ATTRIBUTE);
  const themes = blocks.map(({ theme }) => (theme === undefined ? start.get(DOCUMENT_ATTRIBUTE) : theme.replace(/^(["'])(.*)\1$/, '$2')));
  // The other blocks need nothing of what the document sets.
  const depending = [...blocks.entries()].filter(([, { theme }]) => (theme === undefined ? inDocument : theme.includes('{')));
  if (depending.length === 0) return themes;

  const starts = lineStarts(content.split('\n'));
  const scopes = scopesAt(content, depending.map(([, { line }]) => starts[line - 1]), start);
  for (const [position, [index, block]] of depending.entries()) {
    const theme = block.theme === undefined ? undefined : themes[index];
    themes[index] = theme === undefined ? scopes[position].get(DOCUMENT_ATTRIBUTE) : substitutePathAttributes(theme, scopes[position]);
  }
  return themes;
}
