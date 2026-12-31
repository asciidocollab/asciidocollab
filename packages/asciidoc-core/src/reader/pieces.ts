import { NO_ANSWERS, type ConditionAnswers } from './conditions';
import { withAnswers } from './document-attributes';
import { isSameAhead, type ValuesAhead } from './text-body';
import { joinDocument, movedPart, type DocumentPart } from './document-parts';
import type { DocumentText, TextChange } from './document-text';
import { isBehind, isSameMark, movedMark, placeKeyOf, timesIncluded, withNewerLines, type Mark, type Until } from './mark';
import type { RunPlace } from './reading-run';
import { runOn, type AskedInclude, type EndOfRun, type Piece } from './piece-run';
import type { IncludeAnswer, IncludeResolver } from './preprocessor';
import type { ReadOptions } from './read-options';
import type { SourceLine } from './source-line';
import { addSpent, isAtLimit, keepsValues, nothingSpent, otherIdBelow } from './spent';
import type { DocumentStructure } from './structure';

/** Pieces of one reading. */
export interface KnownPieces {
  /** What was read. */
  readonly text: DocumentText;
  /** In order, those of a whole document from the first line on. */
  readonly pieces: readonly Piece[];
  /** What conditions were told. */
  readonly answers: ConditionAnswers;
  /** Whether more than conditions found the answers. */
  readonly answersAreAttributes: boolean;
  /** What the render has carried out before the text, as far as the reading knew. */
  readonly ahead: ValuesAhead | null;
}

/** A document that was read in pieces. */
export interface ReadPieces extends KnownPieces {
  /** The file behind which the reading stopped, or null where it went on to the end. */
  readonly until: Until | null;
  /** Whether something was left out because the document is too large. */
  readonly isLimited: boolean;
  /** The attributes behind the last piece, without what was found in their place, and what the text has to start with for them. */
  readonly end: Pick<DocumentStructure, 'attributes' | 'shownAttributes'> & { readonly ahead: ValuesAhead | null };
  /** How many lines were read for it, and not taken from an older reading. */
  readonly linesRead: number;
}

/** How a document is read in pieces. */
export interface PiecesOptions {
  /** The file behind which nothing more is needed. */
  readonly until?: Until | null;
  /** What a complete reading has found that the render carries out before the text, for one that stops and can not find it. */
  readonly ahead?: ValuesAhead | null;
  /**
   * Takes out of a part of the document what nobody needs; nothing by default.
   *
   * @param part - What was found in it.
   * @returns What is to be kept.
   */
  readonly keep?: (part: DocumentPart) => DocumentPart;
}

const isSameAnswer = (one: IncludeAnswer, other: IncludeAnswer): boolean =>
  typeof one === 'object' && typeof other === 'object'
    ? one.file === other.file && one.content === other.content
    : one === other;

/**
 * Whether what was found once would be found again.
 *
 * @param asked - An include that was looked for.
 * @param resolveInclude - Finds the files of now.
 */
export const isAnsweredAgain = ({ question, answer }: AskedInclude, resolveInclude: IncludeResolver): boolean =>
  isSameAnswer(answer, resolveInclude(...question));

/**
 * Finds what conditions are told otherwise in two readings.
 *
 * @param before - One of them.
 * @param options - What the other one is read with.
 * @returns The names, and all of them where the two do not mean the same by an answer.
 */
export function namesAnsweredOtherwise(
  before: Pick<KnownPieces, 'answers' | 'answersAreAttributes'>,
  { answers = NO_ANSWERS, answersAreAttributes = false }: ReadOptions,
): string[] {
  const names = new Set([...before.answers.keys(), ...answers.keys()]);
  return [...names].filter(
    (name) => before.answersAreAttributes !== answersAreAttributes || before.answers.get(name) !== answers.get(name),
  );
}

function movedPiece(piece: Piece, start: Mark, file: string, change: TextChange): Piece {
  const known = change.moved.get(piece);
  if (known !== undefined) return known;
  const moved = {
    ...piece,
    start: movedMark(start, file, change),
    from: piece.from + change.lines,
    to: piece.to + change.lines,
    found: movedPart(piece.found, file, change),
  };
  change.moved.set(piece, moved);
  return moved;
}

/** The pieces of another reading, as far as they are right in this one. */
export class KeptPieces {
  private readonly otherNames: readonly string[];
  private readonly startsAlike: boolean;
  private readonly resolveInclude: IncludeResolver;
  private readonly known = new Map<number, Piece | null>();
  private byPlace: ReadonlyMap<string, number> | null = null;

  /**
   * Starts to look for them.
   *
   * @param before - The other reading.
   * @param text - The text that is read now.
   * @param change - What is different between the two texts.
   * @param options - What it is read with.
   * @param ahead - What the render carries out before the text.
   */
  constructor(
    readonly before: KnownPieces,
    private readonly text: DocumentText,
    private readonly change: TextChange,
    options: ReadOptions,
    ahead: ValuesAhead | null,
  ) {
    this.startsAlike = isSameAhead(before.ahead, ahead);
    this.otherNames = namesAnsweredOtherwise(before, options);
    this.resolveInclude = options.resolveInclude ?? (() => 'unavailable');
  }

  /**
   * A piece where it stands in the text of now, if it was read again as it was.
   *
   * @param index - Its number.
   * @returns Null where anything it depends on is different, except for its start.
   */
  at(index: number): Piece | null {
    const known = this.known.get(index);
    if (known !== undefined || !this.has(index)) return known ?? null;
    const piece = this.placed(index);
    const isRight =
      piece !== null &&
      (piece.start !== null || this.startsAlike) &&
      this.otherNames.every((name) => !piece.looked.has(name)) &&
      piece.asked.every((asked) => isAnsweredAgain(asked, this.resolveInclude));
    const found = isRight ? piece : null;
    this.known.set(index, found);
    return found;
  }

  /** The piece where it stands now, or null for one with other lines. */
  private placed(index: number): Piece | null {
    const { text, change } = this;
    const piece = this.before.pieces[index];
    if (change.isNone || piece.to <= change.above) return piece;
    return piece.start !== null && piece.from >= change.below ? movedPiece(piece, piece.start, text.file, change) : null;
  }

  /** Where a piece starts, which is right as soon as the piece above it is. Null at the start of the document. */
  startOf(index: number): Mark | null {
    return (this.placed(index) ?? this.before.pieces[index]).start;
  }

  /** Whether there is such a piece. */
  has(index: number): boolean {
    return index < this.before.pieces.length;
  }

  /**
   * Looks for a piece that starts at a place.
   *
   * @param key - The place, as {@link placeKeyOf} names it.
   * @returns Its number, or undefined.
   */
  numberAt(key: string): number | undefined {
    this.byPlace ??= new Map(this.before.pieces.flatMap((_, index) => {
      const start = this.placed(index)?.start;
      return start ? [[placeKeyOf(start), index] as const] : [];
    }));
    return this.byPlace.get(key);
  }
}

/** How a document is gone through. */
interface PieceReading {
  /** An older reading, or null to read everything. */
  readonly before: ReadPieces | null;
  /** What that one has left. */
  readonly kept: KeptPieces | null;
  readonly until: Until | null;
  readonly ahead: ValuesAhead | null;
  readonly keep: (part: DocumentPart) => DocumentPart;
  /** Whether to make one piece of it. */
  readonly isWhole: boolean;
}

/** Reads a document and cuts it into pieces on the way, wherever it finds no kept one. */
class PieceReader {
  private readonly pieces: Piece[] = [];
  private readonly spent = nothingSpent();
  private linesRead = 0;
  /** The lines of the files that were open where a kept piece was met, by those that piece had for them. */
  private newerLines: ReadonlyMap<readonly SourceLine[], readonly SourceLine[]> = new Map();
  private end: ReadPieces['end'];
  private stoppedAt: Until | null;
  private includesItself = false;

  constructor(private readonly text: DocumentText, private readonly options: ReadOptions, private readonly reading: PieceReading) {
    this.end = reading.before?.end ?? { attributes: new Map(), shownAttributes: new Map(), ahead: null };
    this.stoppedAt = reading.before?.until ?? null;
  }

  /** Takes the kept pieces and reads what is between them, some thousand lines at a time. */
  *read(): Generator<void, ReadPieces> {
    const { kept, until } = this.reading;
    for (let index: number | null = 0; index !== null && (index === 0 || kept?.has(index) === true); ) {
      const piece: Piece | null = kept?.at(index) ?? null;
      if (piece !== null && this.keepsSameValues(piece)) {
        this.take(piece);
        index += 1;
        continue;
      }
      const start = this.withNewerLines(kept?.startOf(index) ?? null);
      index =
        start !== null && until !== null && isBehind(start, timesIncluded(start.included, until.file), until)
          ? this.stopAt(start)
          : yield* this.readFrom(start, index);
    }
    // What the lines of a document are that includes itself is known at its end only.
    if (this.includesItself) return yield* new PieceReader(this.text, this.options, { ...this.reading, before: null, kept: null, isWhole: true }).read();
    const { answers = NO_ANSWERS, answersAreAttributes = false } = this.options;
    return {
      text: this.text,
      pieces: this.pieces,
      answers,
      answersAreAttributes,
      ahead: this.reading.ahead,
      until: this.stoppedAt,
      isLimited: isAtLimit(this.spent),
      end: this.end,
      linesRead: this.linesRead,
    };
  }

  /** Whether the places in a piece would keep their values below what was read so far, and its ids what they are, as where it was read. */
  private keepsSameValues({ keepsValues: before, spent, looked }: Piece): boolean {
    if (looked.has(otherIdBelow(this.spent))) return false;
    if (before === 'none') return !keepsValues(this.spent);
    return before === 'all' && keepsValues({ grownCharacters: this.spent.grownCharacters + spent.grownCharacters });
  }

  private withNewerLines(mark: Mark | null): Mark | null {
    return mark && withNewerLines(mark, this.newerLines);
  }

  private take(piece: Piece): void {
    const start = this.withNewerLines(piece.start);
    this.pieces.push(start === piece.start ? piece : { ...piece, start });
    addSpent(this.spent, piece.spent);
  }

  private stopAt({ attributes, shown }: Mark): null {
    this.end = { attributes: attributes.all, shownAttributes: shown.all, ahead: null };
    this.stoppedAt = this.reading.until;
    return null;
  }

  /**
   * Reads from a place on.
   *
   * @param start - The place.
   * @param index - The number of the kept piece that starts there.
   * @returns The number of the kept piece to go on with, or null where nothing more is needed.
   */
  private *readFrom(start: Mark | null, index: number): Generator<void, number | null> {
    const { reason, attributes: { attributes, shown }, linesRead } = yield* this.run(start, index);
    this.linesRead += linesRead;
    this.includesItself = reason === 'itself';
    if (typeof reason === 'number') return reason;
    this.stoppedAt = reason === 'behind' ? this.reading.until : null;
    this.end = { attributes: attributes.all, shownAttributes: shown.all, ahead: shown.ahead };
    return null;
  }

  private run(start: Mark | null, index: number): Generator<void, EndOfRun<number | 'behind'>> {
    const { until, ahead, keep, isWhole } = this.reading;
    return runOn<number | 'behind'>(this.text, this.options, {
      start, spent: this.spent, ahead, isWhole, keep,
      add: (piece) => {
        this.pieces.push(piece);
      },
      stopAt: (place, mark, timesOf) => this.meets(place, index, mark) ?? (until !== null && isBehind(place, timesOf(until.file), until) ? 'behind' : null),
    });
  }

  /** The number of a kept piece further down that starts at a place in the same way, or null. */
  private meets(place: RunPlace, index: number, mark: () => Mark): number | null {
    const { kept } = this.reading;
    if (kept === null) return null;
    const met = kept.numberAt(placeKeyOf(place)) ?? index;
    const start = met > index ? kept.at(met)?.start : null;
    if (!start || !isSameMark(start, mark())) return null;
    const { files } = mark();
    this.newerLines = new Map(start.files.flatMap(({ lines }, open) => (lines === files[open].lines ? [] : [[lines, files[open].lines] as const])));
    return met;
  }
}

/**
 * Reads a document in pieces, and only those again that depend on something that has changed: a piece is what it was when
 * its lines, the files it includes, the attributes it looks at and all that decides how it starts are.
 *
 * @param text - The document.
 * @param options - What it is read with.
 * @param before - An older reading, of any text and with any answers but otherwise the same options.
 * @param pieces - How to read it.
 * @returns The pieces. Between two steps something else may run, as long as `options` finds the same files.
 */
export function* readPiecesInSteps(
  text: DocumentText,
  options: ReadOptions,
  before: ReadPieces | null,
  { until = null, ahead: found = null, keep = (part) => part }: PiecesOptions = {},
): Generator<void, ReadPieces> {
  function* startWith(ahead: ValuesAhead | null, older: ReadPieces | null): Generator<void, ReadPieces> {
    const isUsable = older !== null && canServe(older, until);
    const change = isUsable ? text.changeSince(older.text) : null;
    const kept = isUsable && change !== null ? new KeptPieces(older, text, change, options, ahead) : null;
    const reading = { until, ahead, keep, isWhole: false };
    const read = yield* new PieceReader(text, options, { ...reading, before: older, kept }).read();
    // What a limit leaves out depends on all that stands above it.
    return kept !== null && read.isLimited
      ? yield* new PieceReader(text, options, { ...reading, before: null, kept: null }).read()
      : read;
  }
  // What comes ahead of the text does not depend on it. So it is mostly what it was, and one more reading is enough where it is not.
  const read = yield* startWith(until === null ? (before?.ahead ?? null) : found, before);
  if (until !== null || isSameAhead(read.ahead, read.end.ahead)) return read;
  const again = yield* startWith(read.end.ahead, read);
  return { ...again, linesRead: read.linesRead + again.linesRead };
}

/**
 * Whether another reading can go on from the pieces of one.
 *
 * @param before - The one that is there. If it has stopped somewhere, it says nothing of what comes below.
 * @param until - Where the other one is to stop.
 */
export const canServe = (before: ReadPieces, until: Until | null): boolean =>
  !before.isLimited &&
  (before.until === null || (until !== null && before.until.file === until.file && before.until.times === until.times));

/**
 * Puts the pieces of a document together.
 *
 * @param read - The pieces.
 * @returns What a reading of the whole would have given.
 */
export function structureOf({ text, pieces, end, answers, answersAreAttributes, isLimited }: ReadPieces): DocumentStructure {
  const isFound = answersAreAttributes && answers.size > 0;
  const attributes = isFound ? withAnswers(end.attributes, answers) : end.attributes;
  const shownAttributes = isFound ? withAnswers(end.shownAttributes, answers) : end.shownAttributes;
  return joinDocument(text.file, text.all, pieces.map(({ found }) => found), { attributes, shownAttributes, isLimited });
}
