import { randomUUID } from 'node:crypto';
import type * as Y from 'yjs';
import { COLLAB_TEXT_NAME } from '@asciidocollab/shared';

/** Counts the changes of a document's text from the first time somebody asks for its token. */
interface TextVersion {
  readonly id: string;
  changes: number;
}

const versions = new WeakMap<Y.Doc, TextVersion>();

/**
 * Names the text a loaded document holds now. A change adds 1 to a number and does nothing else: it reads no text, and
 * not what was changed. A room that is loaded anew counts under another name, so no token ever comes back with another text.
 *
 * @param document - The document in memory.
 * @returns Another token after each change.
 */
export function tokenOfLiveText(document: Y.Doc): string {
  let version = versions.get(document);
  if (version === undefined) {
    const counted: TextVersion = { id: randomUUID(), changes: 0 };
    document.getText(COLLAB_TEXT_NAME).observe(() => {
      counted.changes += 1;
    });
    versions.set(document, counted);
    version = counted;
  }
  return `${version.id}.${version.changes}`;
}
