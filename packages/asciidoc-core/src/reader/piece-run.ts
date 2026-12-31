import type { BodyState } from './block-reader';
import type { ValuesAhead } from './text-body';
import type { DocumentPart } from './document-parts';
import type { DocumentText } from './document-text';
import type { FileStarts } from './file-starts';
import type { Mark } from './mark';
import type { IncludeAnswer, IncludeResolver } from './preprocessor';
import type { ReadOptions } from './read-options';
import { ReadingRun, type RunPlace } from './reading-run';
import { ASKED_FOR_ID, CHARACTERS_SEARCHED_AS_LINE, differenceOf, keepsValues, type Spent } from './spent';
import { Pace } from './steps';

/** How many lines a piece has at least. */
const LINES_IN_PIECE = 64;

/**
 * The same of a file that is read by itself. It is short, so that its conditions would stand in the same piece and be
 * tried in every way together. Many pieces of a whole book would take too long to compare.
 */
const LINES_IN_PIECE_ALONE = 8;

/** Whether a file is read by itself, as it starts within a book or is read for its effect on others. */
const isAlone = ({ onlyEffects, startInText }: ReadOptions): boolean => onlyEffects !== undefined || startInText !== undefined;

/** An include that was looked for, and what was found. */
export interface AskedInclude {
  /** The target, the file with the directive, and those that are open. */
  readonly question: Parameters<IncludeResolver>;
  /** The file, or why there is none. */
  readonly answer: IncludeAnswer;
}

/** A piece of a document from one place between two blocks to another, with all it depends on. */
export interface Piece {
  /** Where it starts, or null at the start of the document. */
  readonly start: Mark | null;
  /** The index of its first line in the document. */
  readonly from: number;
  /** The index behind the last line that was looked at for it, which is at least the one below: a line can be put in between. */
  readonly to: number;
  /** The includes in it. */
  readonly asked: readonly AskedInclude[];
  /** The attributes and comparisons that were looked for. */
  readonly looked: ReadonlySet<string>;
  /** What it uses of the limits. */
  readonly spent: Spent;
  /** Which of its places keep their values: those above the line from which on the document has grown too long. */
  readonly keepsValues: 'all' | 'some' | 'none';
  /** What stands in it. */
  readonly found: DocumentPart;
}

/** What a run goes on from, and what becomes of what it reads. */
export interface PieceRunOptions<Reason> {
  /** Where to start, or null for the first line. */
  readonly start: Mark | null;
  /** What was used of the limits above, which the run adds to. */
  readonly spent: Spent;
  /** Counts what is read, along with others where they share it. */
  readonly pace?: Pace;
  /** Told where the included files start, if anybody wants to know. */
  readonly starts?: FileStarts;
  /** What the render carries out before the text, where an earlier reading has found it. */
  readonly ahead: ValuesAhead | null;
  /** Whether to make one piece of all that is left. */
  readonly isWhole: boolean;
  /**
   * Takes out of a part of the document what nobody needs.
   *
   * @param part - What was found in it.
   * @returns What is to be kept.
   */
  readonly keep: (part: DocumentPart) => DocumentPart;
  /**
   * Asked at each place between two blocks below the start.
   *
   * @param place - Where the run is.
   * @param mark - Gives all that decides how the lines below are read.
   * @param timesOf - Says how often a file was included so far.
   * @returns Why to stop there, or null to go on.
   */
  readonly stopAt: (place: RunPlace, mark: () => Mark, timesOf: (file: string) => number) => Reason | null;
  /**
   * Takes a piece.
   *
   * @param piece - The next one.
   * @param end - Where the one behind it starts, or null at the end of the document.
   */
  readonly add: (piece: Piece, end: Mark | null) => void;
}

/** Where a run has stopped. */
export interface EndOfRun<Reason> {
  /** What `stopAt` has said; at the end of the document; or where that has included itself. */
  readonly reason: Reason | 'end' | 'itself';
  /** The place, or null where nothing goes on from there. */
  readonly mark: Mark | null;
  /** The attributes there, without what is found in their place. */
  readonly attributes: Pick<Mark, 'attributes' | 'shown'>;
  /** How many lines were read, or searched for parts of files, which takes less. */
  readonly linesRead: number;
}

/** Which of its places a piece keeps the values of, by what was used of the limits above it and at its end. */
function valuesKept(above: Spent, below: Spent): Piece['keepsValues'] {
  if (keepsValues(below)) return 'all';
  return keepsValues(above) ? 'some' : 'none';
}

/** Goes on in a document and cuts what it reads into pieces. */
class PieceCutter<Reason> {
  private readonly run: ReadingRun;
  private readonly leastLines: number;
  /** Where the piece starts that is read. */
  private above: Mark | null;
  private asked: AskedInclude[] = [];
  private looked = new Set<string>();
  private spentAbove: Spent;
  private linesAbove = 0;
  private reason: EndOfRun<Reason>['reason'] = 'end';

  constructor(
    private readonly text: DocumentText,
    private readonly options: ReadOptions,
    private readonly settings: PieceRunOptions<Reason>,
  ) {
    const { start, spent, pace = new Pace(), starts, ahead } = settings;
    this.above = start;
    this.spentAbove = { ...spent };
    this.leastLines = isAlone(options) ? LINES_IN_PIECE_ALONE : LINES_IN_PIECE;
    const resolveInclude: IncludeResolver = (...question) => this.resolve(question);
    const look = (name: string): void => {
      this.looked.add(name);
    };
    this.run = new ReadingRun(text, { ...options, resolveInclude }, { mark: start, spent, pace, ahead, look, starts });
  }

  *read(): Generator<void, EndOfRun<Reason>> {
    const { spent, isWhole } = this.settings;
    const searchedBefore = spent.searched;
    const attributes = yield* this.run.read(isWhole ? undefined : (state) => this.isEnd(state));
    // Where it has only come to that behind the last place, too.
    if (this.includesItself) this.reason = 'itself';
    else if (this.reason === 'end') this.cut(null);
    const { reason } = this;
    const mark = reason === 'end' || reason === 'itself' ? null : this.above;
    const linesSearched = Math.floor((spent.searched - searchedBefore) / CHARACTERS_SEARCHED_AS_LINE);
    return { reason, mark, attributes, linesRead: this.run.source.linesTaken + linesSearched };
  }

  private resolve(question: AskedInclude['question']): IncludeAnswer {
    const answer = this.options.resolveInclude?.(...question) ?? 'unavailable';
    this.asked.push({ question, answer });
    return answer;
  }

  private get includesItself(): boolean {
    return !this.settings.isWhole && this.run.timesOf(this.text.file) > 0;
  }

  private isEnd(state: BodyState): boolean {
    const found = this.reasonAt(state);
    this.reason = found ?? this.reason;
    return found !== null;
  }

  /** Why to stop between two blocks, or null to go on. The piece above ends here in both cases if it is long enough. */
  private reasonAt(state: BodyState): EndOfRun<Reason>['reason'] | null {
    if (this.includesItself) return 'itself';
    const { place, source } = this.run;
    if (place === null || source.linesTaken === 0) return null;
    let made: Mark | null = null;
    const mark = (): Mark => (made ??= this.run.markAt(place, state, this.above));
    const reason = this.settings.stopAt(place, mark, (file) => this.run.timesOf(file));
    if (reason === null && source.linesTaken - this.linesAbove < this.leastLines) return null;
    this.cut(mark());
    return reason;
  }

  /** Ends a piece, below which the next one starts. */
  private cut(next: Mark | null): void {
    const { recorder, source } = this.run;
    const { spent, keep, add } = this.settings;
    const found = keep(recorder.takePart(next?.files ?? [], next?.regions));
    // The first id stands in this very piece.
    if (this.spentAbove.ids === 0) this.looked.delete(ASKED_FOR_ID.later);
    const piece: Piece = {
      start: this.above,
      from: this.above?.from ?? 0,
      to: next === null ? Infinity : Math.max(source.linesSeen, next.from + 1),
      asked: this.asked,
      looked: this.looked,
      spent: differenceOf(spent, this.spentAbove),
      keepsValues: valuesKept(this.spentAbove, spent),
      found,
    };
    add(piece, next);
    this.above = next;
    this.asked = [];
    this.looked = new Set();
    this.spentAbove = { ...spent };
    this.linesAbove = source.linesTaken;
  }
}

/**
 * Reads on in a document from a place between two blocks, and cuts what it reads into pieces.
 *
 * @param text - The document.
 * @param options - What it is read with.
 * @param settings - Where to start and to stop.
 * @returns Why and where it has stopped. Between two steps of some thousand lines something else may run.
 */
export const runOn = <Reason>(
  text: DocumentText,
  options: ReadOptions,
  settings: PieceRunOptions<Reason>,
): Generator<void, EndOfRun<Reason>> => new PieceCutter(text, options, settings).read();
