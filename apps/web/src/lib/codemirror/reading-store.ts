import { DocumentReadings, type ReadOptions } from '@asciidocollab/asciidoc-core';

/** What a document is read for: the whole of it, the open file in it, that file by itself where the book has a part of it, and the outline of the PDF. */
export type ReadingUse = 'book' | 'open' | 'part' | 'pdf';

/**
 * The readings all parts of the editor share. A text that has changed is read again only where it has, from what is known
 * of the text before. Of each use only the latest text is kept, as nobody asks for an older one.
 */
export class ReadingStore {
  private readonly kept = new Map<ReadingUse, DocumentReadings>();
  /** The file the readings for `open` were made for. They end behind it. */
  private openFile = '';

  /**
   * Finds the readings of a document, or starts new ones.
   *
   * @param use - What they are for.
   * @param content - The text of the document.
   * @param options - What it is read with.
   * @param file - The open file, where they are for that.
   * @returns The readings, the same ones as before where nothing in them is another.
   */
  readingsOf(use: ReadingUse, content: string, options: ReadOptions, file = ''): DocumentReadings {
    if (use === 'open' && this.openFile !== file) this.kept.delete(use);
    if (use === 'open') this.openFile = file;
    const own = this.kept.get(use);
    const known = [this.kept.get('book'), own].find((readings) => readings?.goOnWith(content, options));
    if (known !== undefined) return known;
    const readings = new DocumentReadings(content, options, own ?? this.kept.get('book') ?? null);
    this.kept.set(use, readings);
    return readings;
  }

  /**
   * Forgets what was read for one use, when nothing shows it any more or something newer is known.
   *
   * @param use - What it was for.
   */
  forget(use: ReadingUse): void {
    this.kept.delete(use);
  }
}
