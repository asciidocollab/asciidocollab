import type { ConditionAnswers } from './conditions';
import { withAnswers } from './document-attributes';
import { CHARACTERS_AS_LINE, workOfCells, type DocumentPart } from './document-parts';
import type { DocumentTrack } from './document-track';
import { isAtOrBehind, isBehind, placeKeyOf, type Mark } from './mark';
import { runOn, type EndOfRun, type Piece } from './piece-run';
import { namesAnsweredOtherwise } from './pieces';
import type { ReadOptions } from './read-options';
import { ReadingWay, type Step, type WayPart } from './reading-way';
import { sizeOfPart } from './size-in-memory';
import { addSpent, isAtLimit, nothingSpent, otherIdBelow } from './spent';
import { OlderSteps, StepsOfParent, type KnownSteps, type StepSource } from './step-sources';
import type { Pace } from './steps';
import type { DocumentStructure } from './structure';

/** Takes out of a part of a reading what nobody needs, as the document has it as well. */
export type KeepOfPart = (part: DocumentPart, beside: readonly DocumentPart[]) => DocumentPart;

/** What some readings take beside the document. */
export interface ReadingCost {
  /** How many lines were read for them. */
  linesRead: number;
  /** The same with what it takes to include files, of which a reading can use a few lines only. */
  work: number;
  /** About how many bytes they have in memory. */
  bytes: number;
  /** Says when something else may run. Many short readings take as long as a long one. */
  readonly pace: Pace;
}

/** How many attributes that conditions ask for take about as long. */
const NAMES_AS_LINE = 8;

/** About what the places before and behind a step take. */
const BYTES_OF_STEP = 2000;

/** What it takes to read a piece, beside its lines. */
function workFor({ spent, looked, found }: Piece): number {
  return spent.characters / CHARACTERS_AS_LINE + Math.floor(looked.size / NAMES_AS_LINE) + workOfCells([found]);
}

/** Where a reading has come to: a piece that the document has as well, a place of its own, or the end. */
type State = { readonly type: 'shared'; readonly index: number } | { readonly type: 'apart'; readonly mark: Mark | null } | { readonly type: 'end' };

/**
 * A reading of the document with other answers to its conditions, which goes only as far as somebody needs it. It takes
 * over what the document has as well, and keeps what is different.
 */
export class SettingReading {
  private found = new ReadingWay();
  private state: State = { type: 'shared', index: 0 };
  private spent = nothingSpent();
  /** The steps of other readings, which may be right here. */
  private readonly sources: readonly StepSource[];
  /** What it does not find as the document does. */
  private readonly names: readonly string[];
  /** Whether it takes over nothing: what a limit leaves out depends on all that stands above. */
  private isByItself: boolean;
  private isWhole = false;
  /** The attributes at the end of the document, once it was there apart from it. */
  private atEnd: Pick<Mark, 'attributes' | 'shown'> | null = null;

  /**
   * Starts at the first line, and reads nothing yet.
   *
   * @param track - The document.
   * @param options - What it is read with, the answers among it.
   * @param parent - The reading that has led to it, or null for the document. It goes on from the first place where the two differ.
   * @param older - What the reading of an older text with these answers has left, if there is one.
   * @param keep - Takes out of a part what nobody needs.
   * @param cost - Learns what it takes.
   */
  constructor(
    private readonly track: DocumentTrack,
    private readonly options: ReadOptions & { readonly answers: ConditionAnswers },
    parent: SettingReading | null,
    older: KnownSteps | undefined,
    private readonly keep: KeepOfPart,
    private readonly cost: ReadingCost,
  ) {
    this.names = namesAnsweredOtherwise(track.read, options);
    this.isByItself = track.read.isLimited;
    if (this.isByItself) this.state = { type: 'apart', mark: null };
    this.sources = [
      ...(parent === null || parent.isByItself || this.isByItself ? [] : [this.goOnFrom(parent)]),
      ...(older === undefined || older.pieces.length === 0 ? [] : [new OlderSteps(older, track, options)]),
    ];
  }

  /** Takes over what another reading has above the first piece that depends on the answers it has not. Returns what it has further down. */
  private goOnFrom(parent: SettingReading): StepSource {
    const names = namesAnsweredOtherwise({ answers: parent.answers, answersAreAttributes: true }, this.options);
    const { way, spent, start } = parent.found.forkAt(names, this.track);
    this.found = way;
    this.spent = spent;
    this.state = start === undefined ? parent.state : { type: 'apart', mark: start };
    return new StepsOfParent(parent.found, names, this.track);
  }

  /** What it has that the document has not, in order. */
  get steps(): readonly Step[] {
    return this.found.allSteps;
  }

  /** All it has. */
  get way(): readonly WayPart[] {
    return this.found.allParts;
  }

  /** What its conditions are told. */
  get answers(): ConditionAnswers {
    return this.options.answers;
  }

  /**
   * Reads on, unless it was there already.
   *
   * @param target - The place to stop at or right behind; null for the end of the document.
   */
  *readTo(target: Mark | null): Generator<void, void> {
    while (!this.isAt(target)) {
      if (this.state.type === 'shared') this.share(this.state.index, target);
      else if (this.state.type === 'apart' && !this.takeKnown(this.state.mark)) yield* this.readFrom(this.state.mark, target);
      if (!this.isByItself && isAtLimit(this.spent)) this.startAgain({ isWhole: false });
    }
  }

  /** Whether nothing is left to read. */
  get isAtEnd(): boolean {
    return this.state.type === 'end';
  }

  /**
   * Reads on past some pieces of the document.
   *
   * @param count - How many.
   */
  *readOn(count: number): Generator<void, void> {
    yield* this.readTo(this.track.read.pieces.at(this.numberOfNext + count)?.start ?? null);
  }

  /** The number of the next piece of the document. */
  private get numberOfNext(): number {
    if (this.state.type === 'shared') return this.state.index;
    return this.track.numberBehind(this.state.type === 'apart' ? this.state.mark : null);
  }

  private isAt(target: Mark | null): boolean {
    if (this.state.type === 'end') return true;
    if (target === null) return false;
    if (this.state.type === 'shared') return this.state.index >= this.track.numberBehind(target);
    return this.state.mark !== null && isAtOrBehind(this.state.mark, target);
  }

  /** Takes over the pieces up to the next one that is different. */
  private share(from: number, target: Mark | null): void {
    const next = this.track.nextAsking([...this.names, otherIdBelow(this.spent)], from);
    const to = Math.min(next, this.track.numberBehind(target));
    if (to > from) {
      this.found.add({ from, to });
      addSpent(this.spent, this.track.spentIn({ from, to }));
    }
    if (to === this.track.length) this.state = { type: 'end' };
    else if (to === next) this.state = { type: 'apart', mark: this.track.read.pieces[to].start };
    else this.state = { type: 'shared', index: to };
  }

  private takeKnown(mark: Mark | null): boolean {
    if (this.isByItself) return false;
    for (const source of this.sources) {
      const step = source.stepAt(mark);
      if (step === null || step.piece.looked.has(otherIdBelow(this.spent))) continue;
      this.add(step, source instanceof StepsOfParent);
      addSpent(this.spent, step.piece.spent);
      this.goTo(step.end);
      return true;
    }
    return false;
  }

  private add(step: Step, isOfParent = false): void {
    this.found.add(step);
    if (!isOfParent) this.cost.bytes += BYTES_OF_STEP + sizeOfPart(step.piece.found);
  }

  /** Goes on at a place, with the document if that is there in the same way. */
  private goTo(mark: Mark | null): void {
    if (mark === null) {
      this.state = { type: 'end' };
      return;
    }
    const index = this.isByItself ? undefined : this.track.numberAt(placeKeyOf(mark), () => mark);
    this.state = index === undefined ? { type: 'apart', mark } : { type: 'shared', index };
  }

  /**
   * Reads on where it stands apart. In a pause somebody else can have read on, or be there no more: each piece counts at
   * once, and nothing more is taken once the state is another one than this has left.
   */
  private *readFrom(start: Mark | null, target: Mark | null): Generator<void, void> {
    const { text, ahead, until } = this.track.read;
    let mine = this.state;
    const end = yield* runOn<'met' | 'there' | 'behind'>(text, this.options, {
      start,
      spent: { ...this.spent },
      pace: this.cost.pace,
      ahead,
      isWhole: this.isWhole,
      keep: (part) => part,
      add: (piece, next) => {
        if (this.state !== mine) return;
        this.addOwn(piece, next);
        mine = next === null ? { type: 'end' } : { type: 'apart', mark: next };
        this.state = mine;
      },
      stopAt: (place, mark, timesOf) => {
        if (this.state !== mine || (target !== null && isAtOrBehind(place, target))) return 'there';
        if (until !== null && isBehind(place, timesOf(until.file), until)) return 'behind';
        return this.isKnown(placeKeyOf(place), mark) ? 'met' : null;
      },
    });
    this.cost.linesRead += end.linesRead;
    this.cost.work += end.linesRead;
    if (this.state !== mine) return;
    this.stopAt(end);
    // A few lines that ask for many names have not come to a pause yet.
    if (this.cost.pace.isDue()) yield;
  }

  /** Adds a piece that was read for it. */
  private addOwn(piece: Piece, end: Mark | null): void {
    const beside = this.track.between(piece.start, end);
    const found = this.keep(piece.found, beside.map((one) => one.found));
    this.add({ piece: { ...piece, found }, end, beside });
    addSpent(this.spent, piece.spent);
    this.cost.work += workFor(piece);
  }

  private stopAt({ reason, attributes, mark }: EndOfRun<'met' | 'there' | 'behind'>): void {
    if (reason === 'end' || reason === 'behind') this.atEnd = attributes;
    if (reason === 'itself') this.startAgain({ isWhole: true });
    else this.goTo(reason === 'behind' ? null : mark);
  }

  private isKnown(key: string, mark: () => Mark): boolean {
    if (this.isByItself) return false;
    return this.track.numberAt(key, mark) !== undefined || this.sources.some((source) => source.has(key, mark));
  }

  /** Reads all of it again: what a document that includes itself is, is known at its end only. */
  private startAgain({ isWhole }: { readonly isWhole: boolean }): void {
    this.isByItself = true;
    this.isWhole = isWhole;
    this.found = new ReadingWay();
    this.spent = nothingSpent();
    this.state = { type: 'apart', mark: null };
  }

  /**
   * Finds what it has between two places that the document has not.
   *
   * @param start - The first place, or null for the start of the document.
   * @param end - The other one, up to which it was read, or null for the end.
   * @returns The steps that have a line between the two.
   */
  stepsBetween(start: Mark | null, end: Mark | null): Step[] {
    return this.found.stepsBetween(start, end);
  }

  /**
   * The attributes behind a step, with what is found in the place of some.
   *
   * @param step - One of its own.
   * @returns What conditions find there, and what the text does.
   */
  attributesBehind(step: Step | undefined): Pick<DocumentStructure, 'attributes' | 'shownAttributes'> {
    const { attributes, shown } = step?.end ?? this.atEnd ?? {};
    const { end } = this.track.read;
    return {
      attributes: withAnswers(attributes?.all ?? end.attributes, this.answers),
      shownAttributes: withAnswers(shown?.all ?? end.shownAttributes, this.answers),
    };
  }

  /** What the reading of the next text with these answers can take over, beside what its parent has. */
  get known(): KnownSteps {
    // Nothing can go on from what has reached a limit.
    const steps = isAtLimit(this.spent) ? [] : [...this.found.ownSteps];
    return {
      text: this.track.read.text,
      pieces: steps.map(({ piece }) => piece),
      steps,
      answers: this.answers,
      answersAreAttributes: true,
      ahead: this.track.read.ahead,
    };
  }
}
