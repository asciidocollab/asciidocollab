import type { ConditionAnswers } from './conditions';
import { withAnswers } from './document-attributes';
import { withCharacters } from './entities';
import { CHARACTERS_AS_LINE, skippedRegionsIn, workOfCells, type DocumentPart } from './document-parts';
import { addNamesInValues, decidingLinesOf, namesIn, setsAny, type DecidingLine } from './deciding-lines';
import type { TextChange } from './document-text';
import { isAtOrBehind, isBehind, isSameMark, movedMark, placeKeyOf, withNewerLines, type Mark } from './mark';
import { runOn, type Piece } from './piece-run';
import { KeptPieces, namesAnsweredOtherwise, type KnownPieces, type ReadPieces } from './pieces';
import type { ReadOptions } from './read-options';
import { ReadingWay, type SharedDocument, type SharedPieces, type Step, type WayPart } from './reading-way';
import { isShown, kindIn, type PlacePart } from './file-places';
import { keyOf, MAX_READINGS_TOGETHER, needsTogether } from './read-structure';
import { sizeOfPart } from './size-in-memory';
import { firstThat, listsByKey, numbersByName, type NumbersByName } from './sorted';
import type { SourceLine } from './source-line';
import { addSpent, differenceOf, isAtLimit, nothingSpent, otherIdBelow, type Spent } from './spent';
import { Pace } from './steps';
import type { DocumentStructure, ReadRegion, SkippedRegion } from './structure';

/** Takes out of a part of a reading what nobody needs, as the document has it as well. */
export type KeepOfPart = (part: DocumentPart, beside: readonly DocumentPart[]) => DocumentPart;

/** Steps of one reading, not all of which follow on each other. */
export interface KnownSteps extends KnownPieces {
  /** The same with the places behind them. */
  readonly steps: readonly Step[];
}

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

const hasAttribute = (target: string): boolean => target.includes('{');

/**
 * What leaves out the lines of a condition that is met.
 *
 * @param region - The condition.
 * @returns It as if it was not met, without its lines.
 */
export const asLeftOut = ({ place, opposite, end }: ReadRegion): SkippedRegion => ({ place, end, needs: opposite, ways: [opposite], lines: new Map() });

/** Whether what a condition needs is one of some attributes, or is compared with one. */
const asksForAny = ({ ways }: SkippedRegion, names: ReadonlySet<string>): boolean => ways.some((way) => [...way.keys()].some((key) => namesIn(key).some((name) => names.has(name))));

/** A condition, and the step its line is in. */
export interface PlacedRegion {
  /** The condition with the lines it leaves out. */
  readonly region: SkippedRegion;
  /** Where it stands. */
  readonly step: Step;
}

/**
 * Tells the lines with a condition apart, wherever their file is included.
 *
 * @param one - The condition.
 * @param one.region - Its place says it.
 */
export const spotOf = ({ region: { place } }: Pick<PlacedRegion, 'region'>): string => `${place.from}\t${place.file}`;

/** The conditions that some steps do not meet. */
export class PlacedRegions {
  /** All of them, in their order. */
  readonly all: readonly PlacedRegion[];
  private byFile: ReadonlyMap<string, readonly PlacedRegion[]> | null = null;
  private bySpot: ReadonlyMap<string, readonly PlacedRegion[]> | null = null;

  /**
   * Finds them.
   *
   * @param steps - Those of the document or of another reading.
   */
  constructor(steps: readonly Step[]) {
    this.all = steps.flatMap((step) => skippedRegionsIn([step.piece.found]).map((region) => ({ region, step })));
  }

  /**
   * Those that leave out some lines of a file.
   *
   * @param file - Its name.
   */
  of(file: string): readonly PlacedRegion[] {
    this.byFile ??= listsByKey(this.all.flatMap((one) => [...one.region.lines.keys()].map((name) => [name, one] as const)));
    return this.byFile.get(file) ?? [];
  }

  /**
   * Finds a condition again where its file is included once more further down.
   *
   * @param one - One of these.
   */
  behind(one: PlacedRegion): readonly PlacedRegion[] {
    this.bySpot ??= listsByKey(this.all.map((other) => [spotOf(other), other] as const));
    const again = this.bySpot.get(spotOf(one)) ?? [];
    return again.slice(again.indexOf(one) + 1);
  }
}

/** What the includes can bring that another reading can have more of. */
interface OtherIncludes {
  /** By the file they stand in and the number of their line: the file, empty where there is none, or null where nobody can say. */
  readonly files: ReadonlyMap<string, ReadonlyMap<number, string | null>>;
  /** By file, the numbers of the lines that conditions of the document leave out. */
  readonly leftOut: ReadonlyMap<string, ReadonlySet<number>>;
  /** By file, which others include it, of those that an include can bring which the document leaves out. */
  readonly includers: ReadonlyMap<string | null, ReadonlySet<string>>;
  /** The attributes in them, and those the values of these are made of. */
  readonly names: ReadonlySet<string>;
  /** The files that set one of these, and those that include such a file. */
  readonly setters: ReadonlySet<string | null>;
}

/** Some files with all that include one of them, be it through others. */
function withIncluders(files: Iterable<string | null>, includers: OtherIncludes['includers']): ReadonlySet<string | null> {
  const found = new Set(files);
  for (const one of found) for (const from of includers.get(one) ?? []) found.add(from);
  return found;
}

function addName(names: Map<string | null, Set<string>>, key: string | null, name: string): void {
  const known = names.get(key);
  if (known === undefined) names.set(key, new Set([name]));
  else known.add(name);
}

/** The document as its own settings make it, from whose pieces all other readings start. */
export class DocumentTrack implements SharedDocument {
  private places: ReadonlyMap<string, number> | null = null;
  private asking: NumbersByName | null = null;
  private others: OtherIncludes | null = null;
  private regions: readonly SkippedRegion[] | null = null;
  private allRegions: readonly SkippedRegion[] | null = null;
  /** Which conditions decide about the target of an include. */
  private readonly deciding = new WeakMap<SkippedRegion, boolean>();
  private canVary: boolean | null = null;
  private readonly settingLines = new Map<string, readonly number[]>();
  private placed: PlacedRegions | null = null;
  private allSteps: readonly Step[] | null = null;
  private filePlaces: ReadonlyMap<string, readonly PlacePart[]> | null = null;
  private leavingOut: ReadonlyMap<string | null, readonly string[]> | null = null;
  /** The file that was asked for last, those that bring it, and which conditions can do so. */
  private asked: { readonly file: string; readonly bringing: ReadonlySet<string | null>; readonly known: WeakMap<SkippedRegion, boolean> } | null = null;
  private readonly above: Spent[] = [nothingSpent()];

  /**
   * Starts to look things up.
   *
   * @param read - The document in its pieces.
   * @param options - What it is read with.
   */
  constructor(readonly read: ReadPieces, private readonly options: ReadOptions) {
    for (const { spent } of read.pieces) {
      const sum = { ...nothingSpent(), ...this.above.at(-1) };
      addSpent(sum, spent);
      this.above.push(sum);
    }
  }

  /** @inheritdoc */
  get pieces(): readonly Piece[] {
    return this.read.pieces;
  }

  /** How many pieces there are. */
  get length(): number {
    return this.read.pieces.length;
  }

  /** The pieces with the places behind them. */
  get steps(): readonly Step[] {
    return (this.allSteps ??= this.read.pieces.map((piece, index) => ({ piece, end: this.read.pieces.at(index + 1)?.start ?? null, beside: [] })));
  }

  /**
   * Finds what the document says about the lines of a file.
   *
   * @param file - The document or one that it includes.
   * @returns Nothing for a file it does not have.
   */
  placesOf(file: string): readonly PlacePart[] {
    this.filePlaces ??= listsByKey(this.read.pieces.flatMap(({ found: { places } }) => places.map((place) => [place.file, place] as const)));
    return this.filePlaces.get(file) ?? [];
  }

  /** The conditions the document does not meet, with the steps they are in. */
  get regionsLeftOut(): PlacedRegions {
    return (this.placed ??= new PlacedRegions(this.steps));
  }

  /**
   * The lines of a file as the include has found it that brings it in.
   *
   * @param file - The document or one that a reading includes.
   * @returns None where nothing includes it.
   */
  linesOf(file: string): readonly SourceLine[] {
    const { text } = this.read;
    return file === text.file ? text.all : text.files.of(this.options.known?.texts.get(file) ?? '', file);
  }

  /** The conditions the document does not meet. */
  private get leftOut(): readonly SkippedRegion[] {
    return (this.regions ??= this.regionsLeftOut.all.map(({ region }) => region));
  }

  /** All conditions of the document. One that is met brings a file only by what it sets for others. */
  private get conditions(): readonly SkippedRegion[] {
    return (this.allRegions ??= [...this.leftOut, ...this.read.pieces.flatMap(({ found }) => found.readRegions.map((region) => asLeftOut(region)))]);
  }

  /** The includes the document leaves out, those with an attribute, and all those in the files these name. */
  private get otherIncludes(): OtherIncludes {
    if (this.others !== null) return this.others;
    const files = new Map<string, Map<number, string | null>>([[this.read.text.file, new Map()], ...this.read.pieces.flatMap(({ found: { places } }) => places.map(({ file }) => [file, new Map<number, string | null>()] as const))]);
    const numbers = new Map<string, Set<number>>();
    for (const { lines } of this.leftOut) for (const [file, some] of lines) for (const number of some) numbers.set(file, (numbers.get(file) ?? new Set()).add(number));
    const contents = new Map<string, string>();
    const names = new Set<string>();
    // The lines of one value have the same list.
    const added = new Set<readonly string[]>();
    const fileOf = (target: string, uses: readonly string[], from: string): string | null => {
      if (!added.has(uses)) for (const name of uses) names.add(name);
      added.add(uses);
      return hasAttribute(target) ? null : this.look(target, from, contents);
    };
    for (const [file, known] of files) {
      for (const { number, target, uses } of decidingLinesOf(this.linesOf(file))) {
        if (target !== null && (uses.length > 0 || numbers.get(file)?.has(number) === true)) known.set(number, fileOf(target, uses, file));
      }
    }
    const includers = new Map<string | null, Set<string>>();
    // Those that are found on the way come up here as well.
    for (const [from, content] of contents) {
      const known = files.get(from) ?? new Map<number, string | null>();
      files.set(from, known);
      for (const { number, target, uses } of decidingLinesOf(this.read.text.files.of(content, from))) {
        if (target === null) continue;
        const file = fileOf(target, uses, from);
        known.set(number, file);
        addName(includers, file, from);
      }
    }
    this.others = { files, leftOut: numbers, includers, names, setters: names.size === 0 ? new Set() : this.settersOf(names, files, includers) };
    return this.others;
  }

  /** Adds to the names all that their values are made of, and finds the files that set one of them. */
  private settersOf(names: Set<string>, files: Map<string, Map<number, string | null>>, includers: Map<string | null, Set<string>>): ReadonlySet<string | null> {
    // An include with a target that is missing an attribute is read or not by what this one says.
    names.add('attribute-missing');
    addNamesInValues(names, [...files.keys()].flatMap((file) => decidingLinesOf(this.linesOf(file))));
    // What the document includes can be left out by another setting, and with it what is set there.
    for (const { found: { events } } of this.read.pieces) {
      for (const event of events) {
        if (event.type !== 'include' || event.file === null) continue;
        const known = files.get(event.place.file);
        if (known !== undefined && !known.has(event.place.line)) known.set(event.place.line, event.file);
        addName(includers, event.file, event.place.file);
      }
    }
    const setting = [...files.keys()].filter((file) => decidingLinesOf(this.linesOf(file)).some(({ sets }) => sets.some((name) => names.has(name))));
    // Nobody can say what stands in a file whose name an attribute gives.
    return withIncluders([...setting, null], includers);
  }

  /** The file a target names, whose text is noted, or nothing where there is none. */
  private look(target: string, from: string, contents: Map<string, string>): string {
    const answer = this.options.resolveInclude?.(withCharacters(target), from, new Set([from]));
    if (typeof answer !== 'object') return '';
    contents.set(answer.file, answer.content);
    return answer.file;
  }

  /** By the file they name, the files with the includes that conditions of the document leave out; under null where nobody can say what one names. */
  private get filesWithLeftOut(): ReadonlyMap<string | null, readonly string[]> {
    const { files, leftOut } = this.otherIncludes;
    return (this.leavingOut ??= listsByKey([...files].flatMap(([from, includes]) => [...includes].flatMap(([number, file]) => (leftOut.get(from)?.has(number) === true ? [[file, from] as const] : [])))));
  }

  /** Whether a condition leaves out an include of one of some files, or one in a file the document does not have. */
  private holdsAny({ lines }: SkippedRegion, wanted: ReadonlySet<string | null>, except: string): boolean {
    const { files } = this.otherIncludes;
    return [...lines].some(([from, numbers]) => {
      if (from === except) return false;
      const includes = files.get(from);
      if (includes === undefined) return decidingLinesOf(this.linesOf(from)).some(({ number, target }) => target !== null && numbers.has(number));
      return includes.size > 0 && [...numbers].some((number) => {
        const file = includes.get(number);
        return file !== undefined && wanted.has(file);
      });
    });
  }

  /** The numbers of the lines of a file that can set an attribute in an include, be it through a file they bring. */
  private settingLinesOf(file: string): readonly number[] {
    const known = this.settingLines.get(file);
    if (known !== undefined) return known;
    const { files, names, setters } = this.otherIncludes;
    const includes = files.get(file);
    const canSet = ({ number, target, sets }: DecidingLine): boolean => sets.some((name) => names.has(name)) || (target !== null && (includes === undefined || setters.has(includes.get(number) ?? null)));
    const found = decidingLinesOf(this.linesOf(file)).filter((line) => canSet(line)).map(({ number }) => number);
    this.settingLines.set(file, found);
    return found;
  }

  /** Whether a condition decides about an attribute in an include, so that it can name another file or other lines. */
  private decidesTarget(region: SkippedRegion): boolean {
    const { names } = this.otherIncludes;
    if (names.size === 0) return false;
    let decides = this.deciding.get(region);
    if (decides === undefined) {
      const { lines, place, end } = region;
      // The lines of one that is met are those between its ends. One without an end leaves out the include as well.
      const setsWithin = (last: number): boolean => {
        const setting = this.settingLinesOf(place.file);
        const first = firstThat(setting, (number) => number > place.line);
        return first < setting.length && setting[first] < last;
      };
      const setsAnyOf = ([file, numbers]: readonly [string, ReadonlySet<number>]): boolean => {
        const setting = this.settingLinesOf(file);
        return [...numbers].some((number) => setting[firstThat(setting, (one) => one >= number)] === number);
      };
      decides = asksForAny(region, names) || (lines.size === 0 ? end !== null && setsWithin(end.line) : [...lines].some((some) => setsAnyOf(some)));
      this.deciding.set(region, decides);
    }
    return decides;
  }

  /** Whether an include can name another file than in the document. */
  get hasOtherTargets(): boolean {
    return (this.canVary ??= this.conditions.some((region) => this.decidesTarget(region)));
  }

  /**
   * Tells whether a condition can bring a file that the document does not include there.
   *
   * @param file - One that the document or another reading has.
   * @param region - The condition, or none to ask for any of the document.
   * @returns True as well where it can only do so together with another one.
   */
  canInclude(file: string, region: SkippedRegion | null = null): boolean {
    if (this.asked?.file !== file) this.asked = { file, bringing: withIncluders([file, null], this.otherIncludes.includers), known: new WeakMap() };
    const { bringing, known } = this.asked;
    if (region === null) return this.hasOtherTargets || [...bringing].some((wanted) => this.filesWithLeftOut.get(wanted)?.some((from) => from !== file) === true);
    const canInclude = known.get(region) ?? (this.holdsAny(region, bringing, file) || this.decidesTarget(region));
    known.set(region, canInclude);
    return canInclude;
  }

  /**
   * Whether some condition can include a file in one more place, where its lines may be something else.
   *
   * @param file - One that the document includes, or itself, which is there once.
   */
  canComeUpAgain(file: string): boolean {
    return file !== this.read.text.file && this.conditions.length > 0 && this.canInclude(file);
  }

  /** The pieces that have a line between two places. */
  between(start: Mark | null, end: Mark | null): readonly Piece[] {
    const { pieces } = this.read;
    const from = start === null ? 0 : this.numberBehind(start);
    const first = start === null ? null : pieces.at(from)?.start;
    const isThere = start === null || (from < pieces.length && first && placeKeyOf(first) === placeKeyOf(start));
    return pieces.slice(isThere ? from : Math.max(0, from - 1), this.numberBehind(end));
  }

  /** What some pieces have used of the limits. */
  spentIn({ from, to }: SharedPieces): Spent {
    return differenceOf(this.above[to], this.above[from]);
  }

  /**
   * Finds the piece that starts where a reading is and in the same way.
   *
   * @param key - Where the reading is, as {@link placeKeyOf} names it.
   * @param mark - Gives all that decides how it goes on.
   * @returns Its number, or undefined.
   */
  numberAt(key: string, mark: () => Mark): number | undefined {
    this.places ??= new Map(this.read.pieces.flatMap(({ start }, index) => (start === null ? [] : [[placeKeyOf(start), index] as const])));
    const index = this.places.get(key);
    const start = index === undefined ? null : this.read.pieces[index].start;
    return start !== null && isSameMark(start, mark()) ? index : undefined;
  }

  /**
   * Finds the next piece that depends on one of some names.
   *
   * @param names - Attributes and comparisons.
   * @param from - The number of the piece to start with.
   * @returns Its number, or that behind the last piece.
   */
  nextAsking(names: readonly string[], from: number): number {
    this.asking ??= numbersByName(this.read.pieces.map(({ looked }) => looked));
    let next = this.length;
    for (const name of names) {
      const numbers = this.asking.get(name) ?? [];
      next = Math.min(next, numbers.at(firstThat(numbers, (number) => number >= from)) ?? next);
    }
    return next;
  }

  /**
   * Finds the first piece that starts at a place or behind it.
   *
   * @param place - A place, or null for the end of the document.
   * @returns Its number, or that behind the last piece.
   */
  numberBehind(place: Mark | null): number {
    return place === null ? this.length : firstThat(this.read.pieces, ({ start }) => start !== null && isAtOrBehind(start, place));
  }
}

/** The steps of another reading, as far as they are right in this one. */
interface StepSource {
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
class StepsOfParent implements StepSource {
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

/** Those of a reading of an older text with the same answers. They get the lines the files have now. */
class OlderSteps implements StepSource {
  private readonly pieces: KeptPieces | null;
  private readonly change: TextChange | null;

  constructor(private readonly known: KnownSteps, private readonly track: DocumentTrack, options: ReadOptions) {
    const { text } = track.read;
    this.change = text.changeSince(known.text);
    this.pieces = this.change && new KeptPieces(known, text, this.change, options, track.read.ahead);
  }

  has(key: string, mark: () => Mark): boolean {
    return this.pieces?.numberAt(key) !== undefined && this.stepAt(mark()) !== null;
  }

  stepAt(mark: Mark | null): Step | null {
    const { pieces, change, known, track } = this;
    const index = mark === null ? 0 : pieces?.numberAt(placeKeyOf(mark));
    const piece = index === undefined ? undefined : pieces?.at(index);
    if (index === undefined || !piece || change === null) return null;
    if (mark === null || piece.start === null ? mark !== piece.start : !isSameMark(piece.start, mark)) return null;
    const old = known.steps[index];
    const newer = new Map(piece.start?.files.map(({ lines }, open) => [lines, mark?.files[open].lines ?? lines] as const));
    const moved = old.end !== null && piece !== old.piece ? movedMark(old.end, track.read.text.file, change) : old.end;
    const end = moved && withNewerLines(moved, newer);
    const beside = track.between(mark, end);
    // It has only what these had not.
    if (beside.length !== old.beside.length || !beside.every(({ found }, at) => found === (change.moved.get(old.beside[at]) ?? old.beside[at]).found)) return null;
    return { piece: piece.start === mark ? piece : { ...piece, start: mark }, end, beside };
  }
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
  constructor(private readonly track: DocumentTrack, private readonly options: ReadOptions & { readonly answers: ConditionAnswers }, parent: SettingReading | null, older: KnownSteps | undefined, private readonly keep: KeepOfPart, private readonly cost: ReadingCost) {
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
    const index = this.state.type === 'shared' ? this.state.index : this.track.numberBehind(this.state.type === 'apart' ? this.state.mark : null);
    yield* this.readTo(this.track.read.pieces.at(index + count)?.start ?? null);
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
    else this.state = to === next ? { type: 'apart', mark: this.track.read.pieces[to].start } : { type: 'shared', index: to };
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

  /** Reads on where it stands apart. In a pause somebody else can have read on, or be there no more: each piece counts at once. */
  private *readFrom(start: Mark | null, target: Mark | null): Generator<void, void> {
    const { until } = this.track.read;
    const { isWhole } = this;
    let mine = this.state;
    const { reason, linesRead, attributes, mark: stoppedAt } = yield* runOn<'met' | 'there' | 'behind'>(this.track.read.text, this.options, {
      start, spent: { ...this.spent }, pace: this.cost.pace, ahead: this.track.read.ahead, isWhole, keep: (part) => part,
      add: (piece, end) => {
        if (this.state !== mine) return;
        const beside = this.track.between(piece.start, end);
        this.add({ piece: { ...piece, found: this.keep(piece.found, beside.map(({ found }) => found)) }, end, beside });
        addSpent(this.spent, piece.spent);
        this.cost.work += piece.spent.characters / CHARACTERS_AS_LINE + Math.floor(piece.looked.size / NAMES_AS_LINE) + workOfCells([piece.found]);
        mine = end === null ? { type: 'end' } : { type: 'apart', mark: end };
        this.state = mine;
      },
      stopAt: (place, mark, timesOf) => {
        if (this.state !== mine || (target !== null && isAtOrBehind(place, target))) return 'there';
        if (until !== null && isBehind(place, timesOf(until.file), until)) return 'behind';
        return this.isKnown(placeKeyOf(place), mark) ? 'met' : null;
      },
    });
    this.cost.linesRead += linesRead;
    this.cost.work += linesRead;
    if (this.state !== mine) return;
    if (reason === 'end' || reason === 'behind') this.atEnd = attributes;
    if (reason === 'itself') this.startAgain({ isWhole: true });
    else this.goTo(reason === 'behind' ? null : stoppedAt);
    // A few lines that ask for many names have not come to a pause yet.
    if (this.cost.pace.isDue()) yield;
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
    return { attributes: withAnswers(attributes?.all ?? end.attributes, this.answers), shownAttributes: withAnswers(shown?.all ?? end.shownAttributes, this.answers) };
  }

  /** What the reading of the next text with these answers can take over, beside what its parent has. */
  get known(): KnownSteps {
    // Nothing can go on from what has reached a limit.
    const steps = isAtLimit(this.spent) ? [] : [...this.found.ownSteps];
    return { text: this.track.read.text, pieces: steps.map(({ piece }) => piece), steps, answers: this.answers, answersAreAttributes: true, ahead: this.track.read.ahead };
  }
}

/** Whether some places of a file show a line of it. */
const isShownIn = (places: readonly PlacePart[], line: number): boolean => isShown(kindIn(places, line));

/** A reading that has come to the end. */
interface WholeReading {
  readonly reading: SettingReading;
  /** What it says by file that the document does not. */
  readonly places: ReadonlyMap<string, readonly PlacePart[]>;
}

/** The readings of one document with other answers than its own. */
export class SettingReadings {
  /** The document as its settings make it. */
  readonly track: DocumentTrack;
  /** What they have taken so far. */
  readonly cost: ReadingCost = { linesRead: 0, work: 0, bytes: 0, pace: new Pace() };
  private readonly readings = new Map<string, SettingReading>();
  private met: readonly WholeReading[] | null = null;

  /**
   * Starts without any.
   *
   * @param document - The document as its settings make it.
   * @param options - What it is read with.
   * @param older - By key, what the readings of an older text have left.
   * @param keep - Takes out of a part of the document what nobody needs.
   */
  constructor(document: ReadPieces, private readonly options: ReadOptions, private readonly older: ReadonlyMap<string, KnownSteps>, private readonly keep: KeepOfPart) {
    this.track = new DocumentTrack(document, options);
  }

  /**
   * Finds a reading, and starts it if there is none.
   *
   * @param answers - What its conditions are told.
   * @param parent - One with fewer answers that has led to this one, or null for the document.
   * @returns The reading, as far as it has come.
   */
  with(answers: ConditionAnswers, parent: SettingReading | null): SettingReading {
    const key = keyOf(answers);
    const known = this.readings.get(key);
    if (known !== undefined) return known;
    const reading = new SettingReading(this.track, { ...this.options, answers, answersAreAttributes: true }, parent, this.older.get(key), this.keep, this.cost);
    this.readings.set(key, reading);
    return reading;
  }

  /**
   * Tells whether what one condition leaves out can decide about others: where one ends in another file or nowhere, or
   * where a text sets what a condition around some lines asks for.
   *
   * @param file - A file.
   * @param lines - The numbers of those of its lines that are looked for.
   * @returns False where each condition can be met by itself.
   */
  *canDependOnMixes(file: string, lines: ReadonlySet<number>): Generator<void, boolean> {
    const pieces = new Set([this.track, ...this.readings.values()].flatMap(({ steps }) => steps.map(({ piece }) => piece)));
    const names = new Set<string>();
    for (const { found } of pieces) {
      const skipped = skippedRegionsIn([found]);
      if ([...skipped, ...found.readRegions].some(({ end }) => end === null)) return true;
      const around = skipped.filter((region) => [...(region.lines.get(file) ?? [])].some((line) => lines.has(line)));
      for (const { ways } of around) for (const way of ways) for (const asked of way.keys()) for (const name of namesIn(asked)) names.add(name);
    }
    const contents = new Set([this.track.read.text.content, ...[...pieces].flatMap(({ asked }) => asked.flatMap(({ answer }) => (typeof answer === 'object' ? [answer.content] : [])))]);
    for (const content of names.size === 0 ? [] : contents) {
      yield;
      if (setsAny(content, names)) return true;
    }
    return false;
  }

  /**
   * Finds readings of the whole document that show most of what it leaves out: each meets as many conditions as go
   * together, a few times, as those can have others in them.
   *
   * @returns The same ones each time.
   */
  *together(): Generator<void, readonly WholeReading[]> {
    if (this.met !== null) return this.met;
    const found: WholeReading[] = [];
    const isRead = ({ lines }: SkippedRegion): boolean => [...lines].some(([file, [first]]) =>
      isShownIn(this.track.placesOf(file), first) || found.some(({ places }) => isShownIn(places.get(file) ?? [], first)));
    let waiting = this.track.regionsLeftOut.all.map(({ region }) => region);
    for (let count = 0; count < MAX_READINGS_TOGETHER; count++) {
      const needs = needsTogether(waiting);
      if (needs.size === 0) break;
      const last = found.at(-1)?.reading ?? null;
      const answersSoFar = last?.answers ?? this.track.read.answers;
      const reading = this.with(new Map([...answersSoFar, ...needs]), last);
      yield* reading.readTo(null);
      const parts = reading.steps.map(({ piece }) => piece.found);
      const places = parts.flatMap((part) => part.places);
      found.push({ reading, places: listsByKey(places.map((place) => [place.file, place] as const)) });
      waiting = [...waiting, ...skippedRegionsIn(parts)].filter((region) => !isRead(region));
    }
    this.met = found;
    return found;
  }

  /** What the readings of the next text can go on from. */
  get known(): ReadonlyMap<string, KnownSteps> {
    return new Map([...this.readings].map(([key, reading]) => [key, reading.known]));
  }
}
