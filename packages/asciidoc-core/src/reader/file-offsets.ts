import type { SourceLine } from './source-line';

/** By how much the levels of titles are shifted at the top of a file, in one of the places where it is included. */
export interface FileOffset {
  /** Its name. */
  readonly file: string;
  /** How often it was included before. */
  readonly repeat: number;
  /** The level offset, which is 0 where nothing shifts the levels. */
  readonly offset: number;
  /** Whether the first block of the file was reached. Until then an entry around the include can still change the offset. */
  readonly isReached: boolean;
  /** Names the place its include stands in, as {@link placeKey} does. */
  readonly around: string;
}

/** An included file whose lines may still come. */
export interface OpenPlace {
  /** Its name. */
  readonly name: string;
  /** How often it was included before. */
  readonly repeat: number;
}

/** Tells the places where files are included from each other. */
const placeKey = (file: string, repeat = 0): string => `${file}\t${repeat}`;

/**
 * Notes the level offset at the top of each included file. That is known where its first block is reached, and not where
 * the file is opened: the lines of a delimited block or a cell are taken together, and only then read one by one.
 */
export class FileOffsets {
  private readonly offsets = new Map<string, FileOffset>();
  /** What was changed since the last part was taken, in order, with what was known before. */
  private readonly changes: Array<{ readonly key: string; readonly before: FileOffset | undefined }> = [];

  /** How much was changed since the last part was taken, to go back to. */
  get changeCount(): number {
    return this.changes.length;
  }

  /**
   * Finds the files whose first block can still come. One that has ended without a block is not among them.
   *
   * @param open - The files whose lines may still come.
   * @returns Those of them, and of the files they are included through, that have had no block yet.
   */
  waitingIn(open: readonly OpenPlace[]): readonly FileOffset[] {
    const waiting = new Set<FileOffset>();
    for (const { name, repeat } of open) {
      // A document that includes itself is around itself.
      for (
        let top = this.offsets.get(placeKey(name, repeat));
        top?.isReached === false && !waiting.has(top);
        top = this.offsets.get(top.around)
      ) {
        waiting.add(top);
      }
    }
    return [...waiting];
  }

  /**
   * Notes that a file is opened.
   *
   * @param file - Its name.
   * @param repeat - How often it was included before.
   * @param offset - The level offset at the include.
   * @param include - The line of the directive.
   */
  open(file: string, repeat: number, offset: number, include: SourceLine): void {
    this.change(placeKey(file, repeat), { file, repeat, offset, isReached: false, around: placeKey(include.file ?? '', include.repeat) });
  }

  private change(key: string, offset: FileOffset): void {
    this.changes.push({ key, before: this.offsets.get(key) });
    this.offsets.set(key, offset);
  }

  /**
   * Notes that a block starts, which can be the first one of its file and of those that file is included through.
   *
   * @param line - Its first line, or one above it.
   * @param offset - The level offset there.
   */
  reach({ file, within, repeat }: SourceLine, offset: number): void {
    const name = file ?? within;
    if (name === undefined) return;
    let key = placeKey(name, repeat);
    for (let top = this.offsets.get(key); top?.isReached === false; top = this.offsets.get(key)) {
      this.change(key, { ...top, offset, isReached: true });
      key = top.around;
    }
  }

  /**
   * Undoes the last changes, because the lines are read again.
   *
   * @param count - How many of them stay.
   */
  goBackTo(count: number): void {
    for (const { key, before } of this.changes.splice(count).toReversed()) {
      if (before === undefined) this.offsets.delete(key);
      else this.offsets.set(key, before);
    }
  }

  /**
   * Goes on below files that a part above has opened.
   *
   * @param files - Those whose first block has not come yet.
   */
  waitFor(files: readonly FileOffset[]): void {
    for (const file of files) this.offsets.set(placeKey(file.file, file.repeat), file);
  }

  /**
   * Hands over what was noted since the last time.
   *
   * @param waiting - The files to go on waiting for.
   * @returns The offsets, among them those of files that still wait.
   */
  take(waiting: readonly FileOffset[]): FileOffset[] {
    const all = [...this.offsets.values()];
    this.offsets.clear();
    this.changes.length = 0;
    this.waitFor(waiting);
    return all;
  }
}
