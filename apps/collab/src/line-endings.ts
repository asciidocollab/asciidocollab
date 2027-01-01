import type * as Y from 'yjs';
import { BYTE_ORDER_MARK, editableText, usualLineEnding, type FileForm, type LineEnding } from '@asciidocollab/domain';
import { COLLAB_TEXT_NAME } from '@asciidocollab/shared';

/** The Y.Map, next to the text, for what a document has to know about its file. */
export const FILE_PROPERTIES = 'file';
const LINE_ENDING = 'lineEnding';
const HAS_BYTE_ORDER_MARK = 'byteOrderMark';

/**
 * The line ending a document's file had when its text was last taken from it.
 *
 * It is kept in the document itself, so it is saved with it and outlives the server. The file tells
 * more, namely the ending of each line, and is asked first; this is for when it has no line break left
 * to go by, as after everything was cut out of it, or is gone.
 *
 * @param document - The shared document.
 * @returns The remembered ending; `\n` when there is nothing to remember.
 */
export function rememberedLineEnding(document: Y.Doc): LineEnding {
  const ending = document.getMap(FILE_PROPERTIES).get(LINE_ENDING);
  // Every editor can write into the document, so anything may be in there.
  return ending === '\r\n' || ending === '\r' ? ending : '\n';
}

/**
 * Remembers the usual line ending of a text taken from the document's file. A text without a line
 * break says nothing about that, and changes nothing.
 *
 * @param document - The shared document.
 * @param fileText - The text with the file's own line endings.
 */
export function rememberLineEnding(document: Y.Doc, fileText: string): void {
  const ending = usualLineEnding(fileText);
  if (ending === null || ending === rememberedLineEnding(document)) return;
  document.getMap(FILE_PROPERTIES).set(LINE_ENDING, ending);
}

/**
 * What a document knows of the form of its file, which the text does not show. Like the line ending, a byte order mark is
 * asked of the file first, and this is for a file that is gone.
 *
 * @param document - The shared document.
 * @returns The form the file had when the text was last taken from it.
 */
export function rememberedFileForm(document: Y.Doc): FileForm {
  const hasByteOrderMark = document.getMap(FILE_PROPERTIES).get(HAS_BYTE_ORDER_MARK) === true;
  return { lineEnding: rememberedLineEnding(document), hasByteOrderMark };
}

/**
 * Remembers the form of the file a text was taken from: its usual line ending, and whether it starts with a byte order mark.
 *
 * @param document - The shared document.
 * @param fileText - The text as the file holds it.
 */
export function rememberFileForm(document: Y.Doc, fileText: string): void {
  rememberLineEnding(document, fileText);
  const isMarked = fileText.startsWith(BYTE_ORDER_MARK);
  if (isMarked !== rememberedFileForm(document).hasByteOrderMark) document.getMap(FILE_PROPERTIES).set(HAS_BYTE_ORDER_MARK, isMarked);
}

/**
 * Puts the text of a file into a document that has none yet.
 *
 * @param document - The empty shared document.
 * @param fileText - The file's text with its own line endings.
 */
export function seedFromFile(document: Y.Doc, fileText: string): void {
  document.transact(() => {
    document.getText(COLLAB_TEXT_NAME).insert(0, editableText(fileText));
    rememberFileForm(document, fileText);
  });
}
