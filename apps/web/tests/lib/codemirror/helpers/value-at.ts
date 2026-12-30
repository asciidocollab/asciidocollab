import type { BookReadings, OpenText } from '@/lib/codemirror/book-readings';
import { inOneGo } from '@/lib/steps';

/**
 * Finds the value of an attribute at the start of a line, as an image there would find it in its target.
 *
 * @param book - The readings of the project.
 * @param open - The file with its text.
 * @param line - The number of the line.
 * @param name - The attribute.
 * @param isInline - Whether the image is part of a text, where a `{set:}` above counts as well.
 * @returns The value, or null where the attribute has none.
 */
export function valueAt(book: BookReadings, open: OpenText, line: number, name: string, isInline = false): string | null {
  const at = open.content.split('\n').slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0);
  // On a line of its own, as an image that is there already would have its own target.
  const content = `${open.content.slice(0, at)}\n${open.content.slice(at)}`;
  const { target } = inOneGo(book.imageInSteps({ ...open, content }, { at, target: `{${name}}`, isInline }));
  return target === `{${name}}` ? null : target;
}
