/**
 * The theme a Mermaid block asks for, as in Asciidoctor Diagram: its own `theme` attribute, or else the
 * document's `:mermaid-theme:`. The preview and the PDF both ask here, so a diagram looks alike in both.
 */
import { substitutePathAttributes } from './attribute-substitution';
import { resolveRenderedAttributeScopesAt } from './extraction';

const DOCUMENT_ATTRIBUTE = 'mermaid-theme';

/** A line after which the theme may be another one: the end of a region that is left out takes back what it set. */
const MAY_CHANGE_RE = /mermaid-theme|^endif::/i;

/**
 * Finds the theme of the Mermaid block at a line.
 *
 * @param line - The 1-based line of the block.
 * @param written - The value of the block's `theme` attribute, with or without its quotes, if it has one.
 * @returns The name of the theme as written, known or not, or `undefined` when nothing asks for one.
 */
export type MermaidThemeFinder = (line: number, written: string | undefined) => string | undefined;

/** Where each line of a text starts, and after the last one where another would. */
function lineStartsOf(lines: readonly string[]): number[] {
  let next = 0;
  return [0, ...lines.map((line) => (next += line.length + 1))];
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
 * Prepares to find the themes of a document's Mermaid blocks. The document is read when the first theme is
 * asked for, and once for all blocks that leave the theme to it.
 *
 * @param content - The document, with its includes in place.
 * @param start - The attributes it starts with, the renderer's own among them: they decide its conditional regions.
 * @returns Finds the theme of one block.
 */
export function mermaidThemeFinder(content: string, start: ReadonlyMap<string, string>): MermaidThemeFinder {
  /** The lines that may change the document's theme, with the theme in effect below each. */
  let changes: Array<{ readonly line: number; readonly theme: string | undefined }> | undefined;

  const readChanges = (): NonNullable<typeof changes> => {
    if (!content.toLowerCase().includes(DOCUMENT_ATTRIBUTE)) return [{ line: 0, theme: start.get(DOCUMENT_ATTRIBUTE) }];
    const lines = content.split('\n');
    const starts = lineStartsOf(lines);
    const mentions = lines.flatMap((line, index) => (MAY_CHANGE_RE.test(line) ? [index + 1] : []));
    const scopes = scopesAt(content, mentions.map((line) => starts[line]), start);
    return [
      { line: 0, theme: start.get(DOCUMENT_ATTRIBUTE) },
      ...mentions.map((line, index) => ({ line, theme: scopes[index].get(DOCUMENT_ATTRIBUTE) })),
    ];
  };

  return (line, written) => {
    if (written === undefined) {
      changes ??= readChanges();
      return changes.findLast((change) => change.line < line)?.theme;
    }
    const theme = written.replace(/^(["'])(.*)\1$/, '$2');
    if (!theme.includes('{')) return theme;
    const [scope] = scopesAt(content, [lineStartsOf(content.split('\n'))[line - 1]], start);
    return substitutePathAttributes(theme, scope);
  };
}
