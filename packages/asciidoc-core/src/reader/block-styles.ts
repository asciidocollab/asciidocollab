import type { LineKind } from './structure';
import { BASIC_SUBSTITUTIONS, NORMAL_SUBSTITUTIONS, VERBATIM_SUBSTITUTIONS, type Substitution } from './substitutions';

/** The styles that make a paragraph a block whose lines show as they are. */
export const VERBATIM_STYLES: ReadonlySet<string> = new Set(['literal', 'listing', 'source', 'verse']);

/** The styles that make a block an admonition. */
export const ADMONITIONS: ReadonlySet<string> = new Set(['NOTE', 'TIP', 'IMPORTANT', 'WARNING', 'CAUTION']);

/** The other styles that make a paragraph a block of another kind. */
const PARAGRAPH_STYLES = new Set(['comment', 'example', 'open', 'pass', 'quote', 'sidebar', 'abstract', 'partintro', ...ADMONITIONS]);

/**
 * Whether a style makes a paragraph a block of another kind.
 *
 * @param style - The first word of the attribute lines above it.
 * @returns False for a style that only other blocks have, and for one nobody knows.
 */
export const isParagraphStyle = (style: string): boolean => VERBATIM_STYLES.has(style) || PARAGRAPH_STYLES.has(style);

/** What the lines of a block are, and what is usually done to their text. */
export type TextContent = readonly [kind: LineKind, usual: readonly Substitution[]];

/** The lines of a paragraph. */
export const TEXT: TextContent = ['text', NORMAL_SUBSTITUTIONS];

/** The lines of a listing. */
export const CODE: TextContent = ['verbatim', VERBATIM_SUBSTITUTIONS];

const FORMULA: TextContent = ['passthrough', BASIC_SUBSTITUTIONS];

/** The blocks whose lines are not read as blocks themselves. */
export const TEXT_BLOCKS: ReadonlyMap<string, TextContent> = new Map([
  ['listing', CODE],
  ['source', CODE],
  ['literal', CODE],
  ['fenced_code', CODE],
  ['verse', ['verbatim', NORMAL_SUBSTITUTIONS]],
  ['pass', ['passthrough', []]],
  ['stem', FORMULA],
  ['latexmath', FORMULA],
  ['asciimath', FORMULA],
]);
