import type { Shift } from './document-parts';
import type { Piece } from './piece-run';
import { withoutFrontMatter } from './included-lines';
import { FileLines, linesOf, ownText, type SourceLine } from './source-line';

/** What two texts of a document have in common, and what is different between that. */
export interface TextChange extends Shift {
  /** Whether all lines are the same. */
  readonly isNone: boolean;
  /** How many lines from the first one on are the same. */
  readonly above: number;
  /** The index in the older text from which on all lines are the same again, further up or down by the shift. */
  readonly below: number;
  /** The pieces of older readings that have moved, so that those who share one still do. */
  readonly moved: WeakMap<Piece, Piece>;
}

/** How many lines from the end on are the same, some of which can stand further up or down. */
function sameFromEnd(old: readonly SourceLine[], now: readonly SourceLine[], above: number): number {
  const oldEnd = old.at(-1)?.from ?? 0;
  const nowEnd = now.at(-1)?.from ?? 0;
  const most = Math.min(old.length, now.length) - above;
  let count = 0;
  while (count < most) {
    const [one, other] = [old[old.length - 1 - count], now[now.length - 1 - count]];
    if (one.text !== other.text || oldEnd - one.from !== nowEnd - other.from) break;
    count++;
  }
  return count;
}

function changeBetween(old: readonly SourceLine[], now: readonly SourceLine[]): Omit<TextChange, 'moved'> {
  let above = 0;
  while (above < old.length && above < now.length && old[above].text === now[above].text && old[above].from === now[above].from) above++;
  return {
    isNone: above === old.length && above === now.length,
    above,
    below: old.length - sameFromEnd(old, now, above),
    lines: now.length - old.length,
    characters: (now.at(-1)?.from ?? 0) - (old.at(-1)?.from ?? 0),
  };
}

/**
 * Takes the lines of an older text where they are still the same, and lets no other line keep the new text in memory.
 * Those of the first text do: as long as one of them is left, that text is kept beside the one of now.
 */
function ownLines(lines: readonly SourceLine[], older: readonly SourceLine[]): readonly SourceLine[] {
  if (older.length === 0) return lines;
  const { above, below, lines: shift } = changeBetween(older, lines);
  return lines.map((line, index) => {
    if (index < above) return older[index];
    return { ...line, text: index - shift >= below ? older[index - shift].text : ownText(line.text) };
  });
}

/** The text of a document, which all readings of it share. */
export class DocumentText {
  /** All its lines. */
  readonly all: readonly SourceLine[];
  /** Those that are read: without the front matter, and without the blank ones at the end, as Asciidoctor prepares a document. */
  readonly lines: readonly SourceLine[];
  /** How many lines of front matter stand above them. */
  readonly skipped: number;
  /** The files it includes, which all readings of it split only once. */
  readonly files = new FileLines();
  /** By older text; that one is not kept for it. */
  private readonly changes = new WeakMap<DocumentText, TextChange>();

  /**
   * Splits a text into lines.
   *
   * @param file - The name of the document.
   * @param content - Its text.
   * @param skipsFrontMatter - Whether the render leaves front matter out.
   * @param older - Another text of the document. The lines the two have in common are taken from it.
   */
  constructor(readonly file: string, readonly content: string, private readonly skipsFrontMatter: boolean, older: DocumentText | null = null) {
    this.all = ownLines(linesOf(content, file), older?.file === file ? older.all : []);
    const read = skipsFrontMatter ? withoutFrontMatter(this.all) : this.all;
    this.skipped = this.all.length - read.length;
    this.lines = read.slice(0, read.findLastIndex((line) => line.text !== '') + 1);
  }

  /**
   * The text as it is now.
   *
   * @param file - The name of the document.
   * @param content - Its text.
   * @param skipsFrontMatter - Whether the render leaves front matter out.
   * @returns This one where it is the same.
   */
  next(file: string, content: string, skipsFrontMatter: boolean): DocumentText {
    return file === this.file && content === this.content && skipsFrontMatter === this.skipsFrontMatter ? this : new DocumentText(file, content, skipsFrontMatter, this);
  }

  /** What stands between the marks of the front matter, or null without any. */
  get frontMatter(): string | null {
    return this.skipped === 0 ? null : this.all.slice(1, this.skipped - 1).map((line) => line.text).join('\n');
  }

  /**
   * What is different from an older text.
   *
   * @param older - The one that was read.
   * @returns Null where the front matter is another one, on which everything depends.
   */
  changeSince(older: DocumentText): TextChange | null {
    if (older.skipped !== this.skipped || older.frontMatter !== this.frontMatter) return null;
    const change = this.changes.get(older) ?? { ...changeBetween(older.lines, this.lines), moved: new WeakMap() };
    this.changes.set(older, change);
    return change;
  }
}
