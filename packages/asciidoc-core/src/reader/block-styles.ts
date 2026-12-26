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
