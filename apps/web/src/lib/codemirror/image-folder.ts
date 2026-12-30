import type { ProjectSymbolIndex } from './asciidoc-symbol-index';

/**
 * Finds the folder in which an image is looked for that somebody writes at a position of the open file, as Asciidoctor
 * renders it.
 *
 * @param position - Where the macro starts.
 * @param content - The text of the file as it is now.
 * @param isInline - Whether it is an `image:` within a text, which can see what a text above has set.
 * @returns The folder after some steps, empty for that of the project.
 */
export type FolderInSteps = (position: number, content: string, isInline: boolean) => Generator<void, string>;

/**
 * Makes what tells the editor the folder for an image that is written or dropped in the open file.
 *
 * @param getIndex - Gives the project as it is known now, or null.
 * @returns The answer for a place.
 */
export const folderForImages = (getIndex: () => ProjectSymbolIndex | null): FolderInSteps => function* (at, content, isInline) {
  const index = getIndex();
  if (index === null) return '';
  const { folder } = yield* index.book.imageInSteps({ file: index.activeFileId, content }, { at, isInline, target: 'x' });
  return folder;
};

/** Says that images are looked for in the folder of the project. */
export const noFolder: FolderInSteps = folderForImages(() => null);
