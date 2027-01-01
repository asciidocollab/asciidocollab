import { NO_ANSWERS, type ConditionAnswers } from './conditions';
import type { FileViews } from './document-attributes';
import type { ValuesAhead } from './text-body';
import { DocumentText } from './document-text';
import { FileStarts } from './file-starts';
import { usesInEverySetting } from './found-uses';
import type { UseQuestion, UsesByFile } from './use-collector';
import { isAtOrBehind, type Until } from './mark';
import { deadLinksInSteps, type DeadLinks, type IsNamed } from './dead-links';
import { FileTexts, idsOfReadingInSteps, type IdsOfReading } from './ids-of-reading';
import type { LinesWanted } from './lines-wanted';
import { JudgedDocument, type OwnReadings } from './own-readings';
import { hasOnlyOtherText } from './plain-regions';
import { canServe, isAnsweredAgain, readPiecesInSteps, structureOf, type ReadPieces } from './pieces';
import { runOn, type AskedInclude, type Piece } from './piece-run';
import type { IncludeAnswer, IncludeResolver } from './preprocessor';
import type { KnownReadings, Reading, ReadOptions } from './read-options';
import { keyOf } from './read-structure';
import { skipsFrontMatter } from './reading-run';
import type { KnownSteps } from './step-sources';
import type { SourceLine } from './source-line';
import { ASKED_FOR_ID, nothingSpent } from './spent';
import { inOneGo } from './steps';
import { usesOfLines, type UsesOfLines } from './uses-of-lines';

const NOTHING_FOUND: IncludeResolver = () => 'unavailable';

const isSameMap = (
  one: ReadonlyMap<string, string> = new Map(),
  other: ReadonlyMap<string, string> = new Map(),
): boolean => one.size === other.size && [...one].every(([name, value]) => other.get(name) === value);

const isSameSet = (one: ReadonlySet<string> = new Set(), other: ReadonlySet<string> = new Set()): boolean =>
  one.size === other.size && [...one].every((name) => other.has(name));

/** Whether two documents start in the same way, so that the pieces of one can be right in the other. */
const startsAs = (one: ReadOptions, other: ReadOptions): boolean =>
  one.file === other.file &&
  one.keep === other.keep &&
  one.mostTaken === other.mostTaken &&
  one.onlyEffects === other.onlyEffects &&
  (one.start ?? 'document') === (other.start ?? 'document') &&
  isSameMap(one.attributes, other.attributes) &&
  isSameSet(one.unset, other.unset) &&
  isSameSet(one.locked, other.locked) &&
  (one.startInText === undefined) === (other.startInText === undefined) &&
  isSameMap(one.startInText?.text, other.startInText?.text) &&
  isSameMap(one.startInText?.early, other.startInText?.early);

/**
 * How many lines are kept, or as much of what takes as much memory. Readings have most of their pieces in common, so
 * that a line that was not read for one counts a tenth.
 */
const MAX_LINES_KEPT = 400_000;
const COST_OF_SHARED_LINE = 0.1;

/** For how many readings of the document those of its lines are kept: that of all of it, and one that stops behind a file. */
const MAX_JUDGED = 2;

/** One reading, and the pieces it was put together from. */
interface KnownReading {
  readonly pieces: ReadPieces;
  readonly reading: Reading;
}

/** The number of the piece that includes a file where it is more than a sample for the first time, for all files. */
function firstIncludesIn(pieces: readonly Piece[], repeats: ReadonlyMap<string, number>): ReadonlyMap<string, number> {
  const first = new Map<string, number>();
  for (const [index, { found }] of pieces.entries()) {
    for (const event of found.events) {
      if (event.type === 'include' && event.file !== null && event.repeat === repeats.get(event.file)) {
        first.set(event.file, index);
      }
    }
  }
  return first;
}

const costOf = ({ pieces, reading: { lineCount, work } }: KnownReading): number =>
  (pieces.linesRead + lineCount * COST_OF_SHARED_LINE) * (work / Math.max(1, lineCount));

/** For how many settings a reading that stops finds what a complete one of an older text has left. */
const MAX_LEFT = 20;

/**
 * The readings of one text of a document, each from the pieces of those before. Of a very long document only some are kept. Nothing
 * here may lead to the readings of the text before that: they would all stay in memory, one for each key somebody types.
 */
export class DocumentReadings implements KnownReadings {
  /** What the document is read with. A reading made with these options is one of these. */
  readonly options: ReadOptions;
  private readonly contents = new Map<string, string>();
  private readonly known = new Map<string, KnownReading>();
  private readonly asked = new Map<string, AskedInclude>();
  /** By key, what a reading of an older text has left. */
  private readonly older: ReadonlyMap<string, ReadPieces>;
  /** The same of the readings that lines were judged by. */
  private readonly olderSettings: ReadonlyMap<string, KnownSteps>;
  /** The readings that the lines are judged by, for each reading of the document that was asked for. */
  private readonly judged = new Map<ReadPieces, JudgedDocument>();
  private linesOfReadings = 0;
  /** By reading, what it was put together from. */
  private readonly pieces = new WeakMap<Reading, ReadPieces>();
  /** By reading, what was found in it. */
  private readonly ids = new WeakMap<Reading, IdsOfReading>();
  /** The number of the piece that includes each file first, by what a reading was put together from. */
  private readonly including = new WeakMap<ReadPieces, ReadonlyMap<string, number>>();
  /** Where the files start that the piece includes which was asked for last. */
  private started: { readonly piece: Piece; readonly starts: FileStarts } | null = null;
  private readonly fileTexts: FileTexts;
  private readonly text: DocumentText;
  /** By answers, what the last complete reading has found that the render carries out before the text. */
  private readonly left: Map<string, ValuesAhead | null>;
  private resolveInclude: IncludeResolver;

  /**
   * Starts without any.
   *
   * @param content - The text of the document.
   * @param options - What it is read with.
   * @param before - The readings of an older text, whose pieces are used again.
   */
  constructor(readonly content: string, options: ReadOptions, before: DocumentReadings | null = null) {
    const { file } = options;
    const isLike = before !== null && startsAs(before.options, options);
    this.older = isLike ? before.latest() : new Map();
    this.olderSettings = isLike ? before.latestSettings() : new Map();
    this.left = new Map(isLike ? [...before.left].slice(-MAX_LEFT) : []);
    this.fileTexts = new FileTexts(this.contents);
    this.text = before === null ? new DocumentText(file, content, skipsFrontMatter(options)) : before.text.next(file, content, skipsFrontMatter(options));
    this.contents.set(file, content);
    this.resolveInclude = options.resolveInclude ?? NOTHING_FOUND;
    this.options = this.withOwnFiles(options);
  }

  /** The text of every file that was read, by its name. */
  get texts(): ReadonlyMap<string, string> {
    return this.contents;
  }

  /** How many lines were read for them, and not taken from other readings. */
  get linesRead(): number {
    return [...this.judged.values()].reduce((sum, { settings }) => sum + settings.cost.linesRead, this.linesOfReadings);
  }

  /** The pieces of the readings that were asked for last. No other reading can go on from one that has reached a limit. */
  private latest(): ReadonlyMap<string, ReadPieces> {
    return this.known.size === 0 ? this.older : new Map([...this.known].flatMap(([key, { pieces }]) => (pieces.isLimited ? [] : [[key, pieces] as const])));
  }

  private latestSettings(): ReadonlyMap<string, KnownSteps> {
    return [...this.judged.values()].at(-1)?.settings.known ?? this.olderSettings;
  }

  private withOwnFiles(options: ReadOptions): ReadOptions {
    return { ...options, known: this, resolveInclude: (...question) => this.look(question) };
  }

  private look(question: Parameters<IncludeResolver>): IncludeAnswer {
    const answer = this.resolveInclude(...question);
    const [target, from, open] = question;
    this.asked.set(JSON.stringify([target, from, ...open]), { question, answer });
    if (typeof answer === 'object') this.contents.set(answer.file, answer.content);
    return answer;
  }

  /** @inheritdoc */
  isOf(content: string, { file, start = 'document' }: ReadOptions): boolean {
    return content === this.content && file === this.options.file && start === (this.options.start ?? 'document');
  }

  /**
   * Goes on with these readings if they are still right.
   *
   * @param content - The text of the document as it is now.
   * @param options - What it is to be read with. The files it includes are looked for here from now on.
   * @returns False, and nothing is changed, where new ones are needed.
   */
  goOnWith(content: string, options: ReadOptions): boolean {
    const { resolveInclude = NOTHING_FOUND } = options;
    if (
      content !== this.content ||
      !startsAs(this.options, options) ||
      ![...this.asked.values()].every((asked) => isAnsweredAgain(asked, resolveInclude))
    ) {
      return false;
    }
    this.resolveInclude = resolveInclude;
    return true;
  }

  /**
   * Reads the document, unless it was read with these answers already.
   *
   * @param answers - What conditions are told.
   * @param areAttributes - Whether all else finds the answers too.
   * @param until - The file behind which nothing more is needed; null to read to the end. What titles and cells further
   *   down leave for the text above them is then what they left in the last complete reading with these answers, of these
   *   readings or those before, and without one it is not known.
   * @returns The reading.
   */
  read(answers: ConditionAnswers, areAttributes: boolean, until: Until | null = null): Reading {
    return inOneGo(this.readInSteps(answers, areAttributes, until));
  }

  /**
   * Reads the document some thousand lines at a time, but for the header, a block joined to a list item, and runs of
   * entries, attribute lists or comments, which it takes in one go.
   *
   * @param answers - What conditions are told.
   * @param areAttributes - Whether all else finds the answers too.
   * @param until - The file behind which nothing more is needed; null to read to the end.
   * @param near - One of these readings with which it may have the most in common.
   * @returns What {@link DocumentReadings.read} gives.
   */
  *readInSteps(answers: ConditionAnswers, areAttributes: boolean, until: Until | null = null, near: Reading | null = null): Generator<void, Reading> {
    return (yield* this.knownInSteps(answers, areAttributes, until, near)).reading;
  }

  private *knownInSteps(answers: ConditionAnswers, areAttributes: boolean, until: Until | null, near: Reading | null = null): Generator<void, KnownReading> {
    const whole = answers.size === 0 ? '' : `${areAttributes}\n${keyOf(answers)}`;
    const key = until === null ? whole : `${whole}\n\n${until.times}\t${until.file}`;
    const known = this.known.get(whole) ?? this.known.get(key);
    if (known !== undefined) return known;
    const others = [
      near === null ? undefined : this.pieces.get(near),
      this.older.get(key),
      ...[...this.known.values()].map(({ pieces }) => pieces),
      ...this.older.values(),
    ];
    const before = others.find((other) => other && canServe(other, until)) ?? null;
    const pieces = yield* readPiecesInSteps(
      this.text,
      { ...this.options, answers, answersAreAttributes: areAttributes },
      before,
      { until, ahead: this.left.get(whole), keep: this.options.keep },
    );
    this.linesOfReadings += pieces.linesRead;
    if (until === null) this.left.set(whole, pieces.ahead);
    const made = { pieces, reading: { ...structureOf(pieces), answers } };
    this.known.set(key, made);
    this.pieces.set(made.reading, pieces);
    this.dropOldest();
    return made;
  }

  /**
   * Finds what a reading was put together from. Readings have those pieces in common that are the same in them.
   *
   * @param reading - One of these.
   * @throws {Error} For a reading of something else.
   */
  piecesOf(reading: Reading): ReadPieces {
    const pieces = this.pieces.get(reading);
    if (pieces === undefined) throw new Error('This is a reading of another document.');
    return pieces;
  }

  /** Lets go of readings while they take too much memory together, but not of that of the document itself. */
  private dropOldest(): void {
    const start = keyOf(this.options.answers ?? NO_ANSWERS);
    let cost = [...this.known.values()].reduce((sum, one) => sum + costOf(one), 0);
    for (const [key, one] of this.known) {
      if (cost <= MAX_LINES_KEPT) return;
      if (keyOf(one.reading.answers) === start) continue;
      this.known.delete(key);
      cost -= costOf(one);
    }
  }

  /**
   * Finds for each line of a file the reading it is judged by.
   *
   * @param file - One that the document reaches.
   * @param until - The file behind which nothing more is needed.
   * @returns The readings with their lines, that of the document first.
   */
  own(file: string, until: Until | null = null): OwnReadings {
    return inOneGo(this.ownInSteps(file, until));
  }

  /**
   * Finds the same with a pause between two steps, in which something else may run.
   *
   * @param file - One that the document reaches.
   * @param until - The file behind which nothing more is needed.
   * @param isWanted - Which of the lines that the document leaves out are asked for; null for all of them.
   * @returns What {@link DocumentReadings.own} gives. The other lines may be missing.
   */
  *ownInSteps(file: string, until: Until | null = null, isWanted: LinesWanted | null = null): Generator<void, OwnReadings> {
    const { readings, isExact } = yield* (yield* this.judgeInSteps(until)).judgeInSteps(file, isWanted);
    return { readings, isExact };
  }

  private *judgeInSteps(until: Until | null): Generator<void, JudgedDocument> {
    const { answers = NO_ANSWERS } = this.options;
    const document = yield* this.knownInSteps(answers, true, until);
    const judged = this.judged.get(document.pieces) ?? new JudgedDocument(document.pieces, document.reading, this.options, this.olderSettings);
    this.judged.set(document.pieces, judged);
    const [oldest] = this.judged;
    if (this.judged.size > MAX_JUDGED) {
      this.linesOfReadings += oldest[1].settings.cost.linesRead;
      this.judged.delete(oldest[0]);
    }
    return judged;
  }

  /**
   * Finds what the files of the document define and use in every setting of its conditions, for a change that has to
   * reach all of it.
   *
   * @param isWanted - Whether somebody asks for the uses in a file; for those in all files without it.
   * @param question - Which uses are looked for; all without it.
   * @returns Each place once, by its file. Between two steps something else may run.
   */
  usesInEverySettingInSteps(isWanted?: (file: string) => boolean, question?: UseQuestion): Generator<void, UsesByFile> {
    const { file, answers, attributes } = this.options;
    return usesInEverySetting({
      file, answers, attributes, isWanted, question, texts: this.contents,
      read: (told, near) => this.readInSteps(told, true, null, near), piecesOf: (reading) => this.piecesOf(reading),
    });
  }

  /**
   * Finds what files define and use, each as its line is read, for those who show or mark a line in the editor.
   *
   * @param wanted - The files, and what kinds of uses.
   * @param until - The file behind which nothing more is needed.
   * @returns Each place once, by its file. Between two steps something else may run.
   */
  *usesOfLinesInSteps(wanted: UsesOfLines, until: Until | null = null): Generator<void, UsesByFile> {
    return yield* usesOfLines(yield* this.judgeInSteps(until), this.fileTexts, wanted);
  }

  /**
   * Whether the document looks for an attribute, in a condition, a target or a text.
   *
   * @param isMeant - Says for the name of one whether it is meant.
   */
  looksFor(isMeant: (name: string) => boolean): boolean {
    const { pieces } = this.piecesOf(this.readAtStart());
    return pieces.some(({ looked }) => [...looked].some((name) => isMeant(name)));
  }

  private readAtStart(): Reading {
    return this.read(this.options.answers ?? NO_ANSWERS, true);
  }

  /**
   * Whether the document only shows another text where some attributes are others, and still has the same files.
   *
   * @param isMeant - Says for the name of one whether it can be another one.
   * @param known - Readings of an older text for which this is so. Only what is not in them is looked at.
   * @returns False as well where only a reading can tell.
   */
  hasSameFilesFor(isMeant: (name: string) => boolean, known: DocumentReadings | null = null): boolean {
    const { pieces } = this.piecesOf(this.readAtStart());
    const linesOf = (file: string): readonly SourceLine[] =>
      file === this.options.file ? this.text.all : this.text.files.of(this.contents.get(file) ?? '', file);
    return hasOnlyOtherText(pieces, linesOf, isMeant, new Set(known?.piecesOf(known.readAtStart()).pieces));
  }

  /**
   * Finds the attributes with which an included file starts. That takes one more look at the lines around its include,
   * which serves all files that are included there.
   *
   * @param file - What the document includes.
   * @returns What holds at its first line where it is included first, or null where the document does not include it.
   */
  startOf(file: string): FileViews | null {
    return this.startIn(this.readAtStart(), file);
  }

  /** Finds the attributes where the header ends, of which a render asks for what counts in the whole document. */
  headerAttributes(): ReadonlyMap<string, string> {
    const starts = new FileStarts(new Map());
    const { answers = NO_ANSWERS } = this.options;
    const { linesRead } = inOneGo(runOn<'read'>(this.text, { ...this.options, answers, answersAreAttributes: true }, {
      start: null, starts, spent: nothingSpent(), ahead: null, isWhole: false, keep: (part) => part, add: () => {}, stopAt: () => 'read',
    }));
    this.linesOfReadings += linesRead;
    return starts.header ?? new Map();
  }

  /**
   * Finds the same for a file that the document includes only with other attributes, as a chapter below a condition.
   *
   * @param file - What some setting of the document includes.
   * @returns What holds at its first line with the least that its include needs, or null where that is none. Between two
   *   steps something else may run.
   */
  *startUnderConditionInSteps(file: string): Generator<void, FileViews | null> {
    for (const { reading: { answers } } of (yield* this.ownInSteps(file)).readings) {
      const start = this.startIn(yield* this.readInSteps(answers, true), file);
      if (start !== null) return start;
    }
    return null;
  }

  private startIn(reading: Reading, file: string): FileViews | null {
    const read = this.piecesOf(reading);
    const { pieces } = read;
    const { firstRepeats } = reading;
    const including = this.including.get(read) ?? firstIncludesIn(pieces, firstRepeats);
    this.including.set(read, including);
    const index = including.get(file);
    if (index === undefined) return null;
    const piece = pieces[index];
    if (this.started?.piece !== piece) this.started = { piece, starts: this.startsIn(piece, pieces.at(index + 1) ?? null, read, firstRepeats) };
    return this.started.starts.of(file);
  }

  /** Reads a piece again, to see where the files start that it includes. */
  private startsIn(
    { start, looked }: Piece,
    next: Piece | null,
    { answers, answersAreAttributes, ahead }: ReadPieces,
    repeats: ReadonlyMap<string, number>,
  ): FileStarts {
    const starts = new FileStarts(repeats);
    const end = next?.start ?? null;
    const { linesRead } = inOneGo(
      runOn<'read'>(
        this.text,
        { ...this.options, answers, answersAreAttributes },
        {
          start,
          starts,
          spent: { ...nothingSpent(), ids: looked.has(ASKED_FOR_ID.later) ? 1 : 0 },
          ahead,
          isWhole: false,
          keep: (part) => part,
          add: () => {},
          stopAt: (place) => (end !== null && isAtOrBehind(place, end) ? 'read' : null),
        },
      ),
    );
    this.linesOfReadings += linesRead;
    return starts;
  }

  /**
   * Finds what a reading has on the page.
   *
   * @param reading - One of these.
   * @returns The names a cross reference finds in it, and the cross references. Between two steps something else may run.
   */
  *idsOfInSteps(reading: Reading): Generator<void, IdsOfReading> {
    const ids = this.ids.get(reading) ?? (yield* idsOfReadingInSteps(reading, this.fileTexts, this.options.start));
    this.ids.set(reading, ids);
    return ids;
  }

  /**
   * Finds the cross references that lead nowhere. One that the document shows is judged by the document alone. One that a
   * condition leaves out leads somewhere if the project has the name, or a reading that lines are judged by shows both.
   *
   * @param file - One that the document reaches.
   * @param isNamed - Says what the texts of the project have, for what no reading of the document can say.
   * @returns Those in the file, with a pause between two steps, in which something else may run.
   */
  *deadLinksInSteps(file: string, isNamed: IsNamed): Generator<void, DeadLinks> {
    const judged = yield* this.judgeInSteps(null);
    return yield* deadLinksInSteps(file, { judged, ids: yield* this.idsOfInSteps(judged.reading), texts: this.fileTexts, start: this.options.start }, isNamed);
  }
}
