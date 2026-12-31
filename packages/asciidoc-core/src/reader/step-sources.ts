import type { TextChange } from './document-text';
import type { DocumentTrack } from './document-track';
import { isSameMark, movedMark, placeKeyOf, withNewerLines, type Mark } from './mark';
import type { Piece } from './piece-run';
import { KeptPieces, type KnownPieces } from './pieces';
import type { ReadOptions } from './read-options';
import type { ReadingWay, SharedDocument, Step } from './reading-way';

/** Steps of one reading, not all of which follow on each other. */
export interface KnownSteps extends KnownPieces {
  /** The same with the places behind them. */
  readonly steps: readonly Step[];
}

/** The steps of another reading, as far as they are right in this one. */
export interface StepSource {
  /**
   * Tells whether a step starts at a place in the same way.
   *
   * @param key - The place, as {@link placeKeyOf} names it.
   * @param mark - Gives all that decides how it goes on.
   * @returns False as well for a step that depends on something that is different here.
   */
  has(key: string, mark: () => Mark): boolean;
  /**
   * Finds that step.
   *
   * @param mark - The place, or null for the start of the document.
   * @returns The step, or null.
   */
  stepAt(mark: Mark | null): Step | null;
}

/** Those of the reading that has led to this one, which has some more answers. */
export class StepsOfParent implements StepSource {
  /**
   * Starts to look for them.
   *
   * @param way - All that reading has.
   * @param names - What is answered here and not there.
   * @param document - The document, with which both have pieces in common.
   */
  constructor(private readonly way: ReadingWay, private readonly names: readonly string[], private readonly document: SharedDocument) {}

  has(key: string, mark: () => Mark): boolean {
    return this.stepFor(key, mark) !== null;
  }

  stepAt(mark: Mark | null): Step | null {
    return mark && this.stepFor(placeKeyOf(mark), () => mark);
  }

  private stepFor(key: string, mark: () => Mark): Step | null {
    const step = this.way.stepAt(key, mark, this.document);
    return step === undefined || this.names.some((name) => step.piece.looked.has(name)) ? null : step;
  }
}

/** Whether a piece starts at a place, and in the same way. */
function startsAt({ start }: Piece, mark: Mark | null): boolean {
  if (mark === null || start === null) return mark === start;
  return isSameMark(start, mark);
}

/** Whether the document has the same beside a step as it had for an older text: the step has only what that had not. */
function hasSameBeside(beside: readonly Piece[], older: readonly Piece[], change: TextChange): boolean {
  const foundIn = (piece: Piece): Piece['found'] => (change.moved.get(piece) ?? piece).found;
  return beside.length === older.length && beside.every(({ found }, at) => found === foundIn(older[at]));
}

/** Those of a reading of an older text with the same answers. They get the lines the files have now. */
export class OlderSteps implements StepSource {
  private readonly pieces: KeptPieces | null;
  private readonly change: TextChange | null;

  /**
   * Starts to look for them.
   *
   * @param known - What that reading has left.
   * @param track - The document as it is now.
   * @param options - What this one is read with.
   */
  constructor(private readonly known: KnownSteps, private readonly track: DocumentTrack, options: ReadOptions) {
    const { text } = track.read;
    this.change = text.changeSince(known.text);
    this.pieces = this.change && new KeptPieces(known, text, this.change, options, track.read.ahead);
  }

  has(key: string, mark: () => Mark): boolean {
    return this.pieces?.numberAt(key) !== undefined && this.stepAt(mark()) !== null;
  }

  stepAt(mark: Mark | null): Step | null {
    const { pieces, change } = this;
    const index = mark === null ? 0 : pieces?.numberAt(placeKeyOf(mark));
    if (index === undefined || change === null) return null;
    const piece = pieces?.at(index) ?? null;
    if (piece === null || !startsAt(piece, mark)) return null;
    const end = this.endOf(piece, mark, index, change);
    const beside = this.track.between(mark, end);
    if (!hasSameBeside(beside, this.known.steps[index].beside, change)) return null;
    return { piece: piece.start === mark ? piece : { ...piece, start: mark }, end, beside };
  }

  /** Where the step ends in the text of now, with the lines the files have where it starts. */
  private endOf(piece: Piece, mark: Mark | null, index: number, change: TextChange): Mark | null {
    const old = this.known.steps[index];
    const moved = old.end !== null && piece !== old.piece
      ? movedMark(old.end, this.track.read.text.file, change)
      : old.end;
    if (moved === null) return null;
    const files = piece.start?.files ?? [];
    return withNewerLines(moved, new Map(files.map(({ lines }, open) => [lines, mark?.files[open].lines ?? lines] as const)));
  }
}
