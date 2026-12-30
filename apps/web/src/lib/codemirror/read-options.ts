import type { FileViews, ReadOptions } from '@asciidocollab/asciidoc-core';

/** Where the texts of a project come from. */
export interface ProjectTexts {
  /**
   * Finds the text of a file.
   *
   * @param fileId - One of the project.
   * @returns It, or null as long as nobody has read it.
   */
  getContent(fileId: string): string | null;
  /**
   * Finds the file an include names.
   *
   * @param fromFileId - The file with the include.
   * @param target - What the include names, with its attributes replaced.
   * @returns The file, or null where the project has none.
   */
  resolveInclude(fromFileId: string, target: string): string | null;
}

/** What a file starts with. */
export interface StartOfFile {
  /** What the main file has before its first line. */
  readonly book: ReadonlyMap<string, string>;
  /** What the files around this one have made of that above its include, or null for a file that no other includes. */
  readonly views: FileViews | null;
  /** The level offset there, or null where that of the project holds. */
  readonly levelOffset: number | null;
}

/** What no entry of a document changes in the preview. */
const LOCKED: ReadonlySet<string> = new Set(['showtitle']);

/**
 * What the block reader needs to read a file of the project as the HTML preview shows it. That renders each file as a
 * document of its own, with what is in effect where the main file includes it. It puts no page around it and shows its
 * title, whatever the project or the document says.
 *
 * @param project - Where its texts come from.
 * @param fileId - The file to read.
 * @param start - What is in effect at its top.
 * @returns The options for `readStructure` and `DocumentReadings`.
 */
export function readOptionsFor(project: ProjectTexts, fileId: string, { book, views, levelOffset }: StartOfFile): ReadOptions & Required<Pick<ReadOptions, 'attributes' | 'resolveInclude'>> {
  return {
    file: fileId,
    attributes: new Map([
      ...(views?.parser ?? book),
      // An offset of 0 counts as well: in an included file the level the project sets does not hold.
      ...(levelOffset === null ? [] : [['leveloffset', String(levelOffset)] as const]),
      ['embedded', ''],
      ['showtitle', ''],
    ]),
    locked: LOCKED,
    ...(views !== null && { startInText: views }),
    resolveInclude: (target, from, open) => {
      const file = project.resolveInclude(from, target);
      // The preview includes no file within itself.
      if (file === null || open.has(file)) return 'missing';
      const content = project.getContent(file);
      return content === null ? 'unavailable' : { file, content };
    },
  };
}
