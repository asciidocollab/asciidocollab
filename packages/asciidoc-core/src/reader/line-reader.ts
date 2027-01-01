import { isCommentFence } from './line-grammar';
import { isBlank, partOf, type SourceLine } from './source-line';
import { LINES_IN_STEP } from './steps';

/** How many directives are read before something else can happen. */
const DIRECTIVES_AT_ONCE = 64;

/** The same of blank lines. */
const BLANK_LINES_AT_ONCE = 20;

/** Where a reader takes its lines from: a list of them, or files with includes and conditions. */
export interface LineSource {
  /**
   * Hands out a line.
   *
   * @returns The next one, or undefined at the end.
   */
  next(): SourceLine | undefined;
  /**
   * Hands out the next line if it is not too far away: any number of directives can stand before it.
   *
   * @param count - How many lines to look at.
   * @returns The line, undefined at the end, or null where more have to be looked at.
   */
  nextWithin(count: number): SourceLine | null | undefined;
  /**
   * Looks ahead without deciding a directive.
   *
   * @returns The next line as it stands in its file, which stays.
   */
  peekAsWritten(): SourceLine | undefined;
  /**
   * Hands the lines on as they stand in their file, directives included, until told otherwise.
   *
   * @param isOn - Whether to start or to end it.
   */
  readAsWritten(isOn: boolean): void;
  /**
   * Takes back the last line, to be read again as any other.
   *
   * @param line - What was handed out.
   */
  takeBack(line: SourceLine): void;
  /**
   * Remembers the place.
   *
   * @returns What goes back to it, given the lines that were handed out since and not used, in their order.
   */
  save(): (held: readonly SourceLine[]) => void;
  /**
   * Undoes an escape.
   *
   * @param line - What was handed out.
   * @returns It with the backslash that kept it from being a directive, or null where this source took none off it.
   */
  withEscape(line: SourceLine): SourceLine | null;
}

/** Lines that have been read before, in which nothing is left to include or to decide. */
export class LineList implements LineSource {
  private at = 0;

  /**
   * Starts at the first of them.
   *
   * @param lines - What is left to read.
   */
  constructor(private readonly lines: readonly SourceLine[]) {}

  next(): SourceLine | undefined {
    return this.lines[this.at++];
  }

  nextWithin(): SourceLine | undefined {
    return this.next();
  }

  peekAsWritten(): SourceLine | undefined {
    return this.lines[this.at];
  }

  readAsWritten(): void {
    // They are read already.
  }

  takeBack(): void {
    this.at--;
  }

  save(): () => void {
    const { at } = this;
    return () => {
      this.at = at;
    };
  }

  withEscape(): null {
    return null;
  }
}

/** Where to stop taking lines. */
export interface LineLimit {
  /** The line that closes the block, before which nothing else stops. */
  readonly terminator?: string;
  /** Stops at the `+` that joins the next block to a list item, unless it is the first line. */
  readonly stopsAtJoint?: boolean;
  /**
   * Stops at a line the caller knows, which stays.
   *
   * @param line - The next one.
   * @returns True to stop.
   */
  readonly stop?: (line: SourceLine) => boolean;
  /** Leaves the line comments among the lines. */
  readonly keepsComments?: boolean;
  /** Takes the blank line at the end too, so that the next block counts as standing right below. */
  readonly takesBlank?: boolean;
  /** Takes the lines as they stand in the file, directives included. */
  readonly isAsWritten?: boolean;
}

/** The lines of a block, and what stood between and behind them. */
export interface TakenLines {
  /** Those between where it started and where it stopped. */
  readonly lines: readonly SourceLine[];
  /** The comments left out of the lines. */
  readonly comments: readonly SourceLine[];
  /** The line that closed the block; undefined when it runs to the end. */
  readonly last: SourceLine | undefined;
}

/** Hands out lines one at a time and takes back those that belong to someone else (`Reader` of Asciidoctor). */
export class LineReader {
  /** The lines handed back and those only looked at, the next one at the end. */
  private held: SourceLine[] = [];

  /**
   * Starts at the first line.
   *
   * @param source - Where they come from.
   */
  constructor(private readonly source: LineSource) {}

  /**
   * Looks at the next line, which decides the directives before it.
   *
   * @returns The line, or undefined at the end.
   */
  peek(): SourceLine | undefined {
    const held = this.held.at(-1);
    if (held !== undefined) return held;
    const next = this.source.next();
    if (next !== undefined) this.held.push(next);
    return next;
  }

  /**
   * Hands out the next line.
   *
   * @returns The line, or undefined at the end.
   */
  take(): SourceLine | undefined {
    return this.held.pop() ?? this.source.next();
  }

  /**
   * Gets the next line ready, for {@link LineReader.peek} and all others.
   *
   * @returns False where that takes longer, to be asked again.
   */
  isReady(): boolean {
    if (this.held.length > 0) return true;
    const next = this.source.nextWithin(DIRECTIVES_AT_ONCE);
    if (next) this.held.push(next);
    return next !== null;
  }

  /**
   * Takes lines back, to hand them out again.
   *
   * @param lines - The next ones, in their order.
   */
  putBack(lines: readonly SourceLine[]): void {
    for (const line of lines.toReversed()) this.held.push(line);
  }

  /**
   * Takes back the attribute lines below a term, or a discrete title, once the line below them has been looked at. Where
   * that is an escaped directive, Asciidoctor takes the first character off the first of them in place of the backslash.
   *
   * @param lines - The lines, in their order.
   * @param next - The line below them, which is the next one.
   * @returns The first of them, as it is now.
   */
  putBackAbove(lines: readonly SourceLine[], next: SourceLine): SourceLine {
    const escaped = this.source.withEscape(next);
    const first = escaped === null ? lines[0] : partOf(lines[0], 1);
    if (escaped !== null) this.held[this.held.length - 1] = escaped;
    this.putBack([first, ...lines.slice(1)]);
    return first;
  }

  /**
   * The line below the next one. Looking at it decides the directives between the two, as it does in Asciidoctor.
   *
   * @param isAsWritten - Takes the line as it stands in its file.
   */
  peekBelow(isAsWritten = false): SourceLine | undefined {
    const first = this.take();
    if (first === undefined) return undefined;
    const below = isAsWritten && this.held.length === 0 ? this.source.peekAsWritten() : this.peek();
    this.held.push(first);
    return below;
  }

  /** Remembers the place; what it returns goes back to it, to read the lines from there again. */
  save(): () => void {
    const held = [...this.held];
    const goBack = this.source.save();
    return () => {
      goBack(this.held.toReversed());
      this.held = held;
    };
  }

  /** The next line, where it is the only one that was taken from the source and not handed out for good. */
  get onlyHeld(): SourceLine | null {
    return this.held.length === 1 ? this.held[0] : null;
  }

  /** Whether every line that was taken from the source is gone. */
  get isEmpty(): boolean {
    return this.held.length === 0;
  }

  /**
   * Goes to the next line that is not blank.
   *
   * @returns The lines it went past, or null when nothing follows.
   */
  skipBlankLines(): SourceLine[] | null {
    const skipped: SourceLine[] = [];
    for (let line = this.peek(); line !== undefined; line = this.peek()) {
      if (line.text !== '') return skipped;
      this.held.pop();
      skipped.push(line);
    }
    return null;
  }

  /**
   * Goes to the next line that is not blank, a few lines at a time. Many files that show nothing, as only conditions stand
   * in them, are blank lines that follow on each other: with a stop between them, each is read again by itself.
   *
   * @returns False where it has not come there yet, and stands at a blank line or knows no line at all.
   */
  skipsBlankLines(): boolean {
    for (let count = 0; this.isReady(); count++) {
      if (this.held.at(-1)?.text !== '') return true;
      if (count === BLANK_LINES_AT_ONCE) return false;
      this.held.pop();
    }
    return false;
  }

  /** Takes the comment lines and blocks of comment that stand here, up to the first line that is something else. */
  takeComments(): { readonly lines: readonly SourceLine[]; readonly blocks: ReadonlyArray<readonly [SourceLine, SourceLine | undefined]> } {
    const lines: SourceLine[] = [];
    const blocks: Array<readonly [SourceLine, SourceLine | undefined]> = [];
    for (let line = this.peek(); line?.text.startsWith('//') === true; line = this.peek()) {
      const isFence = isCommentFence(line.text);
      if (line.text.startsWith('///') && !isFence) break;
      this.held.pop();
      lines.push(line);
      if (!isFence) continue;
      const block = this.takeUntil({ terminator: line.text, isAsWritten: true, keepsComments: true });
      for (const inner of block.lines) lines.push(inner);
      blocks.push([line, block.last]);
      if (block.last !== undefined) lines.push(block.last);
    }
    return { lines, blocks };
  }

  /** Takes the lines that begin with two slashes, whatever follows (`Reader.skipLineComments`). */
  takeLineComments(): SourceLine[] {
    const lines: SourceLine[] = [];
    for (let line = this.peek(); line?.text.startsWith('//') === true; line = this.peek()) {
      this.held.pop();
      lines.push(line);
    }
    return lines;
  }

  /**
   * Takes lines up to the one that closes them, which is gone too, or without a terminator up to a blank line or
   * another stop, which stays (`Reader.readLinesUntil`).
   *
   * @param limit - Where to stop.
   * @returns The lines.
   */
  takeUntil(limit: LineLimit): TakenLines {
    const taking = this.taking(limit);
    while (!taking.goOn());
    return taking;
  }

  /**
   * Starts to do the same some thousand lines at a time.
   *
   * @param limit - Where to stop.
   * @returns What takes them.
   */
  taking(limit: LineLimit): LineTaking {
    if (limit.isAsWritten) this.source.readAsWritten(true);
    return new LineTaking(this, limit, (last) => {
      if (limit.isAsWritten) this.source.readAsWritten(false);
      if (last === undefined || limit.terminator !== undefined || (limit.takesBlank && isBlank(last))) return;
      if (limit.isAsWritten && this.held.length === 0) this.source.takeBack(last);
      else this.held.push(last);
    });
  }

  /**
   * Does the same as {@link takeUntil} with a pause after some thousand lines each.
   *
   * @param limit - Where to stop.
   * @returns The lines.
   */
  *takeUntilInSteps(limit: LineLimit): Generator<void, TakenLines> {
    const taking = this.taking(limit);
    while (!taking.goOn()) yield;
    return taking;
  }
}

/** Takes the lines of one block. */
export class LineTaking implements TakenLines {
  readonly lines: SourceLine[] = [];
  readonly comments: SourceLine[] = [];
  last: SourceLine | undefined = undefined;

  /**
   * Starts without any.
   *
   * @param reader - Hands them out.
   * @param limit - Where to stop.
   * @param finish - Told of the line that has stopped it, once.
   */
  constructor(private readonly reader: LineReader, private readonly limit: LineLimit, private readonly finish: (last: SourceLine | undefined) => void) {}

  /**
   * Takes some thousand lines.
   *
   * @returns Whether these were the last ones.
   */
  goOn(): boolean {
    const { reader, limit, lines, comments } = this;
    for (let count = 0; count < LINES_IN_STEP; count++) {
      if (!reader.isReady()) return false;
      const line = reader.take();
      if (
        line === undefined ||
        (limit.terminator === undefined
          ? this.stopsAt(line, limit, lines.length > 0)
          : line.text === limit.terminator && !line.isJoint)
      ) {
        this.last = line;
        this.finish(line);
        return true;
      }
      const isComment = line.text.startsWith('//') && !line.text.startsWith('///') && !limit.keepsComments;
      (isComment ? comments : lines).push(line);
    }
    return false;
  }

  private stopsAt(line: SourceLine, limit: LineLimit, hasLines: boolean): boolean {
    if (isBlank(line)) return true;
    if (limit.stopsAtJoint && hasLines && line.text === '+' && !line.isJoint) return true;
    return limit.stop?.(line) ?? false;
  }
}
