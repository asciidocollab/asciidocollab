/** The characters Asciidoctor has for passthroughs, which no author writes. */
const PASSTHROUGH_MARKS = /[\u0096\u0097]/g;

/** A control character that shows as nothing just as they do, and means nothing to Asciidoctor. */
const HARMLESS = '\u0095';

/**
 * Replaces the invisible characters that Asciidoctor has for itself. Badly decoded text can hold them. The replacement
 * is as long, so that lines and columns stay.
 *
 * @param text - The text of a document, or the value of an attribute.
 * @returns The text without them.
 */
export function withoutPassthroughMarks(text: string): string {
  return text.replaceAll(PASSTHROUGH_MARKS, HARMLESS);
}
