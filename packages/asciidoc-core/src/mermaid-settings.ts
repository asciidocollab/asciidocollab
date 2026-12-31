/**
 * What a Mermaid block asks for, as in Asciidoctor Diagram: its own `theme` and `config` attributes, or else
 * the document's `:mermaid-theme:` and `:mermaid-config:`. The preview and the PDF both ask here, so a
 * diagram looks alike in both.
 */
import { substitutePathAttributes } from './attribute-substitution';
import { singleLineConditional } from './conditional-regions';
import { DocumentReadings, readStructure, type IncludeResolver, type LineKind } from './reader';
import { kindsIn } from './reader/read-structure';

/** What a block can ask for: the names of its attributes. */
const SETTINGS = ['theme', 'config'] as const;

/** The attributes that say how a diagram is to be drawn, as written, for those that something sets. */
export type MermaidSettings = Partial<Record<(typeof SETTINGS)[number], string>>;

/** A Mermaid block of a document. */
export interface MermaidBlock {
  /** The 1-based line it starts at. */
  readonly line: number;
  /** The values of its own attributes, with or without their quotes. */
  readonly settings: MermaidSettings;
}

/** The name the document is read under, and the start of the names of the files that are put into it to ask at their place. */
const DOCUMENT = '';
const PLACE = 'mermaid-block-';

/** Gives the text of a place. The other includes are in place already; one that is left names a file that cannot be read. */
const resolveInclude: IncludeResolver = (target) => (target.startsWith(PLACE) ? { file: target, content: `:${target}:` } : 'missing');

/**
 * The attributes in effect where some blocks start, by their lines. Above each block the document gets an include of an
 * entry, which can stand wherever a block starts: the reader knows what holds where a file starts.
 */
function scopesAt(content: string, starts: ReadonlySet<number>, start: ReadonlyMap<string, string>): (line: number) => ReadonlyMap<string, string> {
  if (starts.size === 0) return () => start;
  const asked = content.split('\n').flatMap((text, index) => (starts.has(index + 1) ? [`include::${PLACE}${index + 1}[]`, text] : [text]));
  const readings = new DocumentReadings(asked.join('\n'), { file: DOCUMENT, attributes: start, resolveInclude });
  return (line) => readings.startOf(`${PLACE}${line}`)?.text ?? start;
}

/** What starts a line that decides which others are read. */
const CONDITION = /^(?:ifn?def|ifeval|endif)::/m;

/** What a line is that is gone before any block is read. */
const NOT_RENDERED: ReadonlySet<LineKind | undefined> = new Set(['directive', 'skipped']);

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
  if (!CONDITION.test(content)) return lines;
  const kinds = kindsIn(readStructure(content, { file: DOCUMENT, attributes: start }), DOCUMENT);
  // What is left of a condition holds its text itself: `ifdef::name[text]`.
  return lines.map((line, index) => (NOT_RENDERED.has(kinds[index]) ? undefined : singleLineConditional(line)?.text ?? line));
}

/**
 * Finds the settings of a document's Mermaid blocks. The document is walked once at most, however many there are.
 *
 * @param content - The document, with its includes in place.
 * @param start - The attributes it starts with, the renderer's own among them: they decide its conditional regions.
 * @param blocks - Where each diagram is, and what it asks for itself.
 * @returns For each block the name of its theme, known or not, and the path of its configuration file, as far as something sets them.
 */
export function mermaidSettings(
  content: string,
  start: ReadonlyMap<string, string>,
  blocks: readonly MermaidBlock[],
): MermaidSettings[] {
  const inDocument = content.toLowerCase().includes('mermaid-');
  // The other blocks need nothing of what the document sets.
  const depending = blocks.filter(({ settings }) =>
    SETTINGS.some((name) => (settings[name] === undefined ? inDocument : settings[name].includes('{'))),
  );
  const scopeAt = scopesAt(content, new Set(depending.map(({ line }) => line)), start);

  return blocks.map(({ line, settings }) => {
    const scope = scopeAt(line);
    const found: MermaidSettings = {};
    for (const name of SETTINGS) {
      const own = settings[name]?.replace(/^(["'])(.*)\1$/, '$2');
      const value = own === undefined ? scope.get(`mermaid-${name}`) : substitutePathAttributes(own, scope);
      if (value !== undefined) found[name] = value;
    }
    return found;
  });
}
