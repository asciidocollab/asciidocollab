import type { DocumentAttributes, FileViews, StoredAttribute } from './document-attributes';
import type { LineKind } from './structure';
import type { SourceLine } from './source-line';
import type { Substitution } from './substitutions';

/** What a line is that the preprocessor has read, and no block yet. */
const NOT_READ: ReadonlySet<LineKind> = new Set(['include', 'skipped']);

/** A file from its include on. */
interface StartedFile {
  /** What the parser sees. */
  readonly parser: DocumentAttributes;
  /** What holds at its include, which is the only place of a file that gives no line. */
  readonly atInclude: FileViews;
  /** What holds at its first line, once that is read. */
  found: FileViews | null;
  /** The number of that line. */
  line?: number;
}

type Values = ReadonlyMap<string, string>;

/** The one of before where both say the same, so that not each of many files keeps its own. */
const oneOf = (now: Values, before: Values | undefined): Values =>
  before?.size === now.size && [...now].every(([name, value]) => before.get(name) === value) ? before : now;

/**
 * Finds what holds where the files a document includes start. That is known when a block takes the first line of one: a
 * list and a table are read ahead, before the text above them has set anything.
 */
export class FileStarts {
  private readonly files = new Map<string, StartedFile>();
  /** What the text sees now, or null in the header. */
  private shown: DocumentAttributes | null = null;
  /** What the parser sees in the cell that is read, or null outside of all cells. */
  private cell: DocumentAttributes | null = null;
  /** What entries have set since the last block, which counts for the text from the next one on. */
  private readonly waiting = new Map<string, string | null>();
  /** The numbers of the lines the files start with, as long as no text with one of them was read. */
  private readonly firstLines = new Map<string, number>();
  private last: FileViews | null = null;
  private atHeader: Values | null = null;

  /**
   * Starts without any.
   *
   * @param repeats - How often each file is included before the place that counts, where it is more than a sample.
   */
  constructor(private readonly repeats: ReadonlyMap<string, number>) {}

  /** What holds where the header of the document ends, or null before that. */
  get header(): ReadonlyMap<string, string> | null {
    return this.atHeader;
  }

  /**
   * Finds what holds at the first line of a file.
   *
   * @param file - One that the lines read so far include.
   * @returns What each view sees there, or null for a file that is not included.
   */
  of(file: string): FileViews | null {
    const started = this.files.get(file);
    return started === undefined ? null : started.found ?? started.atInclude;
  }

  /**
   * Notes an include, of which only one of a file counts.
   *
   * @param file - What it includes.
   * @param repeat - How often it was included before.
   * @param parser - What the parser sees.
   */
  open(file: string, repeat: number, parser: DocumentAttributes): void {
    if (this.repeats.get(file) === repeat) this.files.set(file, { parser, atInclude: this.shared(this.viewsOf(parser)), found: null });
  }

  /**
   * Notes what the text sees from here on.
   *
   * @param shown - Its attributes, which go on changing.
   */
  see(shown: DocumentAttributes): void {
    this.shown = shown;
    this.waiting.clear();
    this.atHeader ??= shown.all;
  }

  /**
   * Notes that a cell which is a document of its own starts or ends.
   *
   * @param parser - What the parser sees from here on; null outside of all cells.
   * @param shown - What the text sees.
   */
  enter(parser: DocumentAttributes | null, shown: DocumentAttributes): void {
    this.cell = parser;
    this.see(shown);
  }

  /**
   * Notes that an entry has set or unset an attribute, which the text does not see yet.
   *
   * @param entry - The attribute.
   */
  wait({ name, value }: StoredAttribute): void {
    if (this.shown !== null) this.waiting.set(name, value);
  }

  /** Notes that the text sees all entries so far. */
  replayed(): void {
    this.waiting.clear();
  }

  /**
   * Notes that some lines are read once more as if it was the first time.
   *
   * @param lines - Where; a file that starts in them does so again.
   */
  readAgain(lines: readonly SourceLine[]): void {
    for (const { file, number, repeat } of lines) {
      if (file !== null && this.counts(file, repeat) && this.files.get(file)?.line === number) {
        this.firstLines.set(file, number);
      }
    }
  }

  /** Lets the files keep what is known of them: what is read next was read before. */
  settle(): void {
    this.firstLines.clear();
  }

  /**
   * Notes that a line is read, which may be the first of its file. The lines of an item, a block or a cell are read
   * together at first, and once more when what stands above them there has counted.
   *
   * @param line - Where.
   * @param kind - What it is.
   */
  read({ file, number, repeat }: SourceLine, kind: LineKind): void {
    const started = file === null || !this.counts(file, repeat) || NOT_READ.has(kind) ? undefined : this.files.get(file);
    if (file === null || started === undefined || (started.found !== null && this.firstLines.get(file) !== number)) return;
    started.found = this.shared(this.viewsOf(started.parser));
    started.line = number;
    this.firstLines.set(file, number);
  }

  /**
   * Notes a text before it is carried out. What its lines above the first one of a file set counts there, for all text of
   * that file: in the document it is part of the same text.
   *
   * @param lines - All lines of the text.
   * @param substitutions - What is done to them.
   * @param isEarly - Whether it is the text of an item, a term or a plain cell.
   */
  readText(lines: readonly SourceLine[], substitutions: readonly Substitution[], isEarly = false): void {
    let after: DocumentAttributes | null = null;
    let from = 0;
    for (const [at, line] of lines.entries()) {
      const started = this.startingAt(line);
      if (at === 0 || !started?.found || this.shown === null) continue;
      after ??= (isEarly ? this.shown.early : this.shown).copy();
      after.carryOut(lines.slice(from, at), substitutions);
      from = at;
      const { all } = after;
      started.found = this.shared({ ...started.found, text: all, ...(isEarly && { early: all }) });
    }
  }

  /** The file that starts with a line, for the first text that has the line. */
  private startingAt({ file, number, repeat }: SourceLine): StartedFile | undefined {
    if (file === null || !this.counts(file, repeat) || this.firstLines.get(file) !== number) return undefined;
    this.firstLines.delete(file);
    return this.files.get(file);
  }

  private counts(file: string, repeat = 0): boolean {
    return this.repeats.get(file) === repeat;
  }

  private viewsOf(attributes: DocumentAttributes): FileViews {
    const parser = attributes.all;
    const withEntries = (view: DocumentAttributes): Values => {
      if (this.waiting.size === 0) return view.all;
      const all = new Map(view.all);
      for (const [name, value] of this.waiting) {
        if (value === null) all.delete(name);
        else all.set(name, value);
      }
      return all;
    };
    return { parser, blocks: this.cell?.all ?? parser, text: this.shown === null ? parser : withEntries(this.shown), early: this.shown === null ? parser : withEntries(this.shown.early) };
  }

  private shared({ parser, blocks, text, early }: FileViews): FileViews {
    const own = blocks === parser ? oneOf(parser, this.last?.parser) : oneOf(blocks, this.last?.blocks);
    this.last = { parser: oneOf(parser, this.last?.parser), blocks: own, text: oneOf(text, this.last?.text), early: oneOf(early, this.last?.early) };
    return this.last;
  }
}
