import { restoreLineEndings, withUnixLineEndings, type LineEnding } from '@asciidocollab/asciidoc-core';

/** The invisible character some Windows tools put in front of a text to say how the file is encoded. */
export const BYTE_ORDER_MARK = '\u{FEFF}';

/** How a file holds its text, beside the text itself. */
export interface FileForm {
  /** What ends its lines, where it has no line break to go by. */
  readonly lineEnding: LineEnding;
  /** Whether it starts with a byte order mark. */
  readonly hasByteOrderMark: boolean;
}

const PLAIN: FileForm = { lineEnding: '\n', hasByteOrderMark: false };

const withoutByteOrderMark = (text: string): string => (text.startsWith(BYTE_ORDER_MARK) ? text.slice(1) : text);

/**
 * Gives the text of a whole file as the editor and every shared document hold it: with `\n` alone, and without the byte
 * order mark the file may start with. The mark belongs to the file and not to its first line.
 *
 * @param fileText - What the file holds.
 * @returns The text to edit, and the one that offsets and versions are about.
 */
export function editableText(fileText: string): string {
  return withUnixLineEndings(withoutByteOrderMark(fileText));
}

/**
 * Gives an edited text the form of the file it goes to, its byte order mark and its line endings: undoes `editableText`.
 *
 * @param text - The edited text.
 * @param original - What the file holds now, or null when it is not there.
 * @param remembered - The form the file had, for what it no longer tells itself.
 * @returns What to write.
 */
export function asFileText(text: string, original: string | null, remembered: FileForm = PLAIN): string {
  const isMarked = original === null ? remembered.hasByteOrderMark : original.startsWith(BYTE_ORDER_MARK);
  const content = restoreLineEndings(withoutByteOrderMark(text), withoutByteOrderMark(original ?? ''), remembered.lineEnding);
  return isMarked ? BYTE_ORDER_MARK + content : content;
}
