/**
 * The theme a Mermaid block asks for, as in Asciidoctor Diagram: its own `theme` attribute, or else the
 * document's `:mermaid-theme:`. The preview and the PDF both ask here, so a diagram looks alike in both.
 */
import { substitutePathAttributes } from './attribute-substitution';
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

  let next = 0;
  const lineStarts = [0, ...content.split('\n').map((line) => (next += line.length + 1))];
  const scopes = scopesAt(content, depending.map(([, { line }]) => lineStarts[line - 1]), start);
  for (const [position, [index, block]] of depending.entries()) {
    const theme = block.theme === undefined ? undefined : themes[index];
    themes[index] = theme === undefined ? scopes[position].get(DOCUMENT_ATTRIBUTE) : substitutePathAttributes(theme, scopes[position]);
  }
  return themes;
}
