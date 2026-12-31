import type { UnknownInclude } from './document-parts';
import type { Place } from './place';
import type { SourceLine } from './source-line';

/** What the parts below have to know of the includes above them whose text is not known. */
export interface KnownOfIncludes {
  /** The last one that stands in an included file. */
  readonly unknown: UnknownInclude | null;
  /** Whether there is any, in the document itself or in an included file. */
  readonly hasUnknown: boolean;
}

/** The includes whose text is not known, and the lines that such a text could make something else of. */
export class UnknownIncludes {
  /** Where they stand, as far as a table that is still to come can hold them. */
  private readonly places: Place[] = [];
  /** Those of them that stand in included files. */
  private inFiles: UnknownInclude | null = null;
  /** Whether a part above has one. */
  private wereAbove = false;
  private readonly doubtfulLines = new Map<string, Set<number>>();

  /**
   * Starts with none.
   *
   * @param document - The name of the document itself.
   */
  constructor(private readonly document: string) {}

  /** Whether one has come up. */
  get hasAny(): boolean {
    return this.wereAbove || this.places.length > 0;
  }

  /** What the parts below have to know of them. */
  get state(): KnownOfIncludes {
    return { unknown: this.inFiles, hasUnknown: this.hasAny };
  }

  /**
   * Notes an include.
   *
   * @param place - The line of its directive.
   */
  add(place: Place): void {
    this.places.push(place);
    if (place.file === this.document) return;
    this.inFiles = { place, before: this.inFiles, count: (this.inFiles?.count ?? 0) + 1 };
  }

  /**
   * Goes on below parts that somebody else has read.
   *
   * @param state - What was known at the end of the last of them.
   */
  goOnFrom({ unknown, hasUnknown }: KnownOfIncludes): void {
    this.inFiles = unknown;
    this.wereAbove = hasUnknown;
    for (let include = unknown; include !== null; include = include.before) this.places.push(include.place);
  }

  /**
   * Notes that the rows of a table are not certain where such an include stands among them: it can make titles of the
   * first ones, or complete the last.
   *
   * @param rows - The lines between the fences.
   * @param end - The fence below them, if there is one.
   */
  addTable(rows: readonly SourceLine[], end: SourceLine | undefined): void {
    if (!this.hasAny) return;
    const firstLines = new Map<string, number>();
    for (const { file, number } of rows) {
      if (file !== null && !firstLines.has(file)) firstLines.set(file, number);
    }
    const isBelowFirst = ({ file, line }: Place): boolean => line > (firstLines.get(file) ?? Infinity);
    const isAboveEnd = ({ file, line }: Place): boolean => end?.file !== file || line < end.number;
    if (this.places.some((place) => isBelowFirst(place) && isAboveEnd(place))) this.addDoubtful(rows);
  }

  /**
   * Notes lines that the text of an include could make something else of.
   *
   * @param lines - Lines above or around it.
   */
  addDoubtful(lines: readonly SourceLine[]): void {
    for (const { file, number } of lines) {
      if (file === null) continue;
      const known = this.doubtfulLines.get(file) ?? new Set();
      this.doubtfulLines.set(file, known.add(number));
    }
  }

  /**
   * Hands over the doubtful lines that were noted since the last time, and forgets them.
   *
   * @returns Their numbers by file.
   */
  takeDoubtful(): Map<string, ReadonlySet<number>> {
    const taken = new Map(this.doubtfulLines);
    this.doubtfulLines.clear();
    return taken;
  }
}
