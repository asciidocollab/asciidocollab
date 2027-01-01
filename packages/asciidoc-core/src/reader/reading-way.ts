import { isAtOrBehind, isSameMark, placeKeyOf, type Mark } from './mark';
import type { Piece } from './piece-run';
import { firstNumber, firstThat } from './sorted';
import { addSpent, nothingSpent, type Spent } from './spent';

/** A piece of a reading, and where the one behind it starts, or null at the end of the document. */
export interface Step {
  /** The piece, which starts in the text of now. */
  readonly piece: Piece;
  /** The place behind it. */
  readonly end: Mark | null;
  /** The pieces of the document that stand there, to which nothing is added that they have as well. */
  readonly beside: readonly Piece[];
}

/** Some pieces of the document that a reading has in common with it. */
export interface SharedPieces {
  /** The number of the first one. */
  readonly from: number;
  /** The number behind the last one. */
  readonly to: number;
}

/** What a reading has at one place: a step of its own, or pieces of the document. */
export type WayPart = Step | SharedPieces;

/** What is asked of the document whose pieces some readings have in common. */
export interface SharedDocument {
  /** Its pieces. */
  readonly pieces: readonly Piece[];
  /**
   * Finds the next piece that depends on one of some names.
   *
   * @param names - Attributes and comparisons.
   * @param from - The number of the piece to start with.
   * @returns Its number, or how many pieces there are.
   */
  nextAsking(names: readonly string[], from: number): number;
  /**
   * What some pieces have used of the limits.
   *
   * @param shared - Their numbers.
   * @returns The amounts.
   */
  spentIn(shared: SharedPieces): Spent;
}

/** A list that goes on from the first items of another one, which can grow in the meantime but keeps what it has. */
class GrowingList<Item> {
  private readonly own: Item[] = [];

  constructor(private readonly above: GrowingList<Item> | null, private readonly countAbove: number) {}

  get length(): number {
    return this.countAbove + this.own.length;
  }

  /** The items it has not in common with the other one. */
  get ownItems(): readonly Item[] {
    return this.own;
  }

  at(index: number): Item {
    return this.above !== null && index < this.countAbove ? this.above.at(index) : this.own[index - this.countAbove];
  }

  add(item: Item): void {
    this.own.push(item);
  }

  get all(): Item[] {
    return this.slice(0);
  }

  slice(from: number, to = this.length): Item[] {
    const own = this.own.slice(Math.max(0, from - this.countAbove), Math.max(0, to - this.countAbove));
    return this.above === null || from >= this.countAbove ? own : [...this.above.slice(from, Math.min(to, this.countAbove)), ...own];
  }

  /** The number of the first item that has something all behind it have as well. */
  firstThat(has: (item: Item) => boolean): number {
    return firstNumber(this.length, (index) => has(this.at(index)));
  }
}

interface Place {
  /** How many parts stand above it. */
  readonly parts: number;
  /** How many of them are steps. */
  readonly steps: number;
  /** What they have used of the limits. */
  readonly spent: Spent;
}

/** Some pieces of the document in a way, and where they start there. */
interface PlacedShare extends Place {
  readonly pieces: SharedPieces;
}

/** Where a reading starts that has other answers than the one it comes from. */
export interface Fork {
  /** What the two have in common. */
  readonly way: ReadingWay;
  /** What that has used of the limits. */
  readonly spent: Spent;
  /** The place of the first piece that can be different: null at the start of the document, undefined where there is no such piece. */
  readonly start: Mark | null | undefined;
}

const TOP: Place = { parts: 0, steps: 0, spent: nothingSpent() };

/**
 * What a reading has, in order. It can go on from the first parts of another way: a book with many conditions has as many
 * readings, and otherwise each would have a copy of all that stands above it.
 */
export class ReadingWay {
  private readonly parts: GrowingList<WayPart>;
  private readonly steps: GrowingList<Step>;
  // What those who go on from this way look for in its own parts, as far as somebody has asked: where they are, and the
  // first step for each name.
  private end: Place;
  private readonly places: Place[] = [];
  private readonly shares: PlacedShare[] = [];
  private readonly asking = new Map<string, number>();
  private readonly starts = new Map<string, number>();

  /**
   * Starts without any part of its own.
   *
   * @param above - The way it goes on from, or null.
   * @param top - Up to where it has the same parts as that one.
   */
  constructor(private readonly above: ReadingWay | null = null, private readonly top: Place = TOP) {
    this.parts = new GrowingList(above?.parts ?? null, top.parts);
    this.steps = new GrowingList(above?.steps ?? null, top.steps);
    this.end = top;
  }

  /** All it has, from the first line on. */
  get allParts(): readonly WayPart[] {
    return this.parts.all;
  }

  /** The steps among them. */
  get allSteps(): readonly Step[] {
    return this.steps.all;
  }

  /** The steps it has not in common with the way it goes on from. */
  get ownSteps(): readonly Step[] {
    return this.steps.ownItems;
  }

  /**
   * Goes on with a part.
   *
   * @param part - What comes next.
   */
  add(part: WayPart): void {
    this.parts.add(part);
    if ('piece' in part) this.steps.add(part);
  }

  /**
   * Finds the steps that have a line between two places.
   *
   * @param start - The first place, or null for the start of the document.
   * @param end - The other one, or null for the end.
   * @returns The steps, in order.
   */
  stepsBetween(start: Mark | null, end: Mark | null): Step[] {
    const from = start === null ? 0 : this.steps.firstThat((step) => step.end === null || !isAtOrBehind(start, step.end));
    return this.steps.slice(
      from,
      end === null
        ? this.steps.length
        : this.steps.firstThat(({ piece }) => piece.start !== null && isAtOrBehind(piece.start, end)),
    );
  }

  /**
   * Goes on with other answers from the first piece that depends on them.
   *
   * @param names - What the answers are to that differ.
   * @param document - The document whose pieces the way has.
   * @returns What stays the same, and where to go on.
   */
  forkAt(names: readonly string[], document: SharedDocument): Fork {
    this.lookAhead(document);
    const step = this.firstStepAsking(names);
    const place = step < this.steps.length ? this.placeOfStep(step) : this.end;
    for (let next = document.nextAsking(names, 0); next < document.pieces.length; ) {
      const share = this.shareWith(next);
      if (share === undefined || share.parts >= place.parts) break;
      const { pieces: { from }, spent } = share;
      if (from > next) {
        next = document.nextAsking(names, from);
        continue;
      }
      const way = new ReadingWay(this, share);
      const above = { ...spent };
      if (next > from) {
        way.add({ from, to: next });
        addSpent(above, document.spentIn({ from, to: next }));
      }
      return { way, spent: above, start: document.pieces[next].start };
    }
    return { way: new ReadingWay(this, place), spent: { ...place.spent }, start: step < this.steps.length ? this.steps.at(step).piece.start : undefined };
  }

  /**
   * Finds the step that starts at a place in the same way.
   *
   * @param key - The place, as {@link placeKeyOf} names it.
   * @param mark - Gives all that decides how it goes on.
   * @param document - The document whose pieces the way has.
   * @returns The step, or undefined.
   */
  stepAt(key: string, mark: () => Mark, document: SharedDocument): Step | undefined {
    this.lookAhead(document);
    const number = this.stepStartingAt(key);
    const step = number === undefined ? undefined : this.steps.at(number);
    return step !== undefined && step.piece.start !== null && isSameMark(step.piece.start, mark()) ? step : undefined;
  }

  /** Looks at the parts that have come since. */
  private lookAhead(document: SharedDocument): void {
    this.above?.lookAhead(document);
    for (const part of this.parts.slice(this.end.parts)) {
      const { parts, steps, spent } = this.end;
      const next = { ...spent };
      this.places.push(this.end);
      if ('piece' in part) {
        for (const name of part.piece.looked) {
          if (!this.asking.has(name)) this.asking.set(name, steps);
        }
        if (part.piece.start !== null) this.starts.set(placeKeyOf(part.piece.start), steps);
        addSpent(next, part.piece.spent);
      } else {
        this.shares.push({ ...this.end, pieces: part });
        addSpent(next, document.spentIn(part));
      }
      this.end = { parts: parts + 1, steps: 'piece' in part ? steps + 1 : steps, spent: next };
    }
  }

  /** The number of the first step that depends on one of some names, or how many there are. */
  private firstStepAsking(names: readonly string[]): number {
    const above = this.above?.firstStepAsking(names) ?? Infinity;
    return above < this.top.steps ? above : Math.min(this.steps.length, ...names.flatMap((name) => this.asking.get(name) ?? []));
  }

  private placeOfStep(step: number): Place {
    if (this.above !== null && step < this.top.steps) return this.above.placeOfStep(step);
    // The last place with so many steps above it: the step stands there, and what it has in common with the document further up.
    return this.places[firstThat(this.places, ({ steps }) => steps > step) - 1];
  }

  /** The first pieces of the document in the way that have one or stand behind it. */
  private shareWith(piece: number): PlacedShare | undefined {
    const above = this.above?.shareWith(piece);
    return above !== undefined && above.parts < this.top.parts ? above : this.shares.at(firstThat(this.shares, ({ pieces }) => pieces.to > piece));
  }

  private stepStartingAt(key: string): number | undefined {
    const above = this.above?.stepStartingAt(key);
    return above !== undefined && above < this.top.steps ? above : this.starts.get(key);
  }
}
