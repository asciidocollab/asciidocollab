import { createHash } from 'node:crypto';
import * as Y from 'yjs';

const digestOf = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * The state a server saved that took a byte order mark for a part of the text.
 *
 * @param fileText - What the file held, with `\n` line breaks.
 * @param typed - What was typed at the end since, and is not in the file.
 */
export function stateOfEarlierServer(fileText: string, typed = ''): Buffer {
  const document = new Y.Doc();
  document.getText('codemirror').insert(0, fileText + typed);
  document.getMap('file').set('sha256', digestOf(fileText));
  document.getMap('file').set('textSha256', digestOf(fileText));
  return Buffer.from(Y.encodeStateAsUpdate(document));
}
