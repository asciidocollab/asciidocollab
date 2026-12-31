import type { BodyState } from './block-reader';
import type { ValuesAhead } from './document-attributes';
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

/**
 * Reads on in a document from a place between two blocks, and cuts what it reads into pieces.
 *
 * @param text - The document.
 * @param options - What it is read with.
 * @param run - Where to start and to stop.
 * @returns Why and where it has stopped. Between two steps of some thousand lines something else may run.
 */
export function* runOn<Reason>(text: DocumentText, options: ReadOptions, { start, spent, pace = new Pace(), starts, ahead, isWhole, keep, stopAt, add }: PieceRunOptions<Reason>): Generator<void, EndOfRun<Reason>> {
  const leastLines = isAlone(options) ? LINES_IN_PIECE_ALONE : LINES_IN_PIECE;
  let above = start;
  let asked: AskedInclude[] = [];
  let looked = new Set<string>();
  const searchedBefore = spent.searched;
  let spentAbove = { ...spent };
  let linesAbove = 0;
  let reason: EndOfRun<Reason>['reason'] = 'end';
  const resolveInclude: IncludeResolver = (...question) => {
    const answer = options.resolveInclude?.(...question) ?? 'unavailable';
    asked.push({ question, answer });
    return answer;
  };
  const run = new ReadingRun(text, { ...options, resolveInclude }, { mark: start, spent, pace, ahead, look: (name) => looked.add(name), starts });
  const cut = (next: Mark | null): void => {
    const found = keep(run.recorder.takePart(next?.files ?? [], next?.regions));
    // The first id stands in this very piece.
    if (spentAbove.ids === 0) looked.delete(ASKED_FOR_ID.later);
    add({ start: above, from: above?.from ?? 0, to: next === null ? Infinity : Math.max(run.source.linesSeen, next.from + 1), asked, looked, spent: differenceOf(spent, spentAbove), keepsValues: keepsValues(spent) ? 'all' : (keepsValues(spentAbove) ? 'some' : 'none'), found }, next);
    above = next;
    asked = [];
    looked = new Set();
    spentAbove = { ...spent };
    linesAbove = run.source.linesTaken;
  };
  const includesItself = (): boolean => !isWhole && run.timesOf(text.file) > 0;
  const reasonAt = (state: BodyState): EndOfRun<Reason>['reason'] | null => {
    if (includesItself()) return 'itself';
    const { place } = run;
    if (place === null || run.source.linesTaken === 0) return null;
    let made: Mark | null = null;
    const mark = (): Mark => (made ??= run.markAt(place, state, above));
    const asked = stopAt(place, mark, (file) => run.timesOf(file));
    if (asked === null && run.source.linesTaken - linesAbove < leastLines) return null;
    cut(mark());
    return asked;
  };
  const isEnd = (state: BodyState): boolean => {
    const found = reasonAt(state);
    reason = found ?? reason;
    return found !== null;
  };
  const attributes = yield* run.read(isWhole ? undefined : isEnd);
  // Where it has only come to that behind the last place, too.
  if (includesItself()) reason = 'itself';
  else if (reason === 'end') cut(null);
  const linesSearched = Math.floor((spent.searched - searchedBefore) / CHARACTERS_SEARCHED_AS_LINE);
  return { reason, mark: reason === 'end' || reason === 'itself' ? null : above, attributes, linesRead: run.source.linesTaken + linesSearched };
}
