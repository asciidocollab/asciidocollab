import type { ConditionAnswers } from './conditions';
import { joinDocument, skippedRegionsIn, type DocumentPart } from './document-parts';
import { areSamples, isOfTitle, isShown, kindIn, type PlacePart } from './file-places';
import { DocumentNames, type NamedHeading } from './heading-names';
import { mayHoldIds } from './inline-ids';
import { titleOf } from './line-grammar';
import type { LinesWanted } from './lines-wanted';
import type { ReadPieces } from './pieces';
import type { Reading, ReadOptions } from './read-options';
import { MAX_LINES_READ, MAX_LINES_READ_TOGETHER, MAX_READINGS_TOGETHER, MAX_TRIES, keyOf, needsTogether } from './read-structure';
import type { Step } from './reading-way';
import { asLeftOut, PlacedRegions, SettingReadings, spotOf, type KeepOfPart, type KnownSteps, type PlacedRegion, type SettingReading } from './setting-readings';
import { listsByKey } from './sorted';
import type { SourceLine } from './source-line';
import { Pace } from './steps';
import { isFirstTime, isSamePlace, type LineKind, type MarkupText, type Place, type SkippedRegion, type StructureEvent } from './structure';

/** Tells a line with a cross reference. */
const HAS_REFERENCE = /<<|xref:/;

/** After how many readings that show no other line of a region none is tried any more: what shows a line can take any time to find out. */
const MAX_IN_VAIN = 256;

/** In how many places a condition is looked at for the same lines, before the conditions within it are tried. */
const MAX_PLACES = 16;

/** After how many lines read, or bytes taken, the conditions that are left are met together and not one by one any more. */
const MAX_LINES_APART = 1_000_000;
const MAX_BYTES_APART = 100_000_000;
/** The same for a document that reaches a limit, of which nothing can be taken over: each condition reads all above it once more. */
const MAX_LINES_APART_AT_LIMIT = 40_000;

/** What a line is in which a cross reference is none. */
const NOT_READ_AS_TEXT: ReadonlySet<LineKind | undefined> = new Set(['verbatim', 'passthrough', 'comment']);

/** What a reading has to say only of lines that it is the first to show. */
const ONLY_FOR_OWN_LINES: ReadonlySet<StructureEvent['type']> = new Set(['unclosed', 'use', 'image']);

/** Some lines of a file, and the one reading that says what they are. */
export interface OwnReading {
  /**
   * One with the least answers that show them. That of the document has all of it. Another one has what stands in and
   * around these lines, and nothing the document has as well: a line without a kind is one it does not speak of.
   */
  readonly reading: Reading;
  /** Their numbers. One that is text here can be in another one as well, which includes the file in a place where it is a title or a link. */
  readonly lines: ReadonlySet<number>;
  /** The titles in these lines, with the ids they have in this reading. */
  readonly headings: readonly NamedHeading[];
}

/** The same with the reading it was taken from. */
export interface JudgedLines extends OwnReading {
  /** Null for that of the document. */
  readonly setting: SettingReading | null;
}

/** What is known of all lines of a file. */
export interface JudgedFile {
  /** That of the document first. */
  readonly readings: readonly JudgedLines[];
  /** The numbers of those no reading shows. */
  readonly leftOut: ReadonlySet<number>;
  /** As {@link OwnReadings} says it. */
  readonly isExact: boolean;
}

/** The readings of all lines of a file. */
export interface OwnReadings {
  /** That of the document first. A line that no condition can show is in none. */
  readonly readings: readonly OwnReading[];
  /**
   * Whether each line has the reading with the least answers. In a file with so many conditions that this would take too
   * long, the last ones are met together, and a line that needs a rare mix of them can be in none.
   */
  readonly isExact: boolean;
}

/**
 * The answers of a reading with those that open a region in it.
 *
 * @param answers - What the reading was told, with which the region is left out.
 * @param way - What the region needs.
 * @returns Null where the two contradict each other.
 */
function answersWith(answers: ConditionAnswers, way: ConditionAnswers): ConditionAnswers | null {
  for (const [name, answer] of way) {
    const known = answers.get(name);
    // An attribute that has only to be set can have any value.
    if (known !== undefined && !(known === true && typeof answer === 'string')) return null;
  }
  return new Map([...answers, ...way]);
}

/** The numbers of the lines a place speaks of: all of the file where it was opened there, or else those with a kind. */
function linesOfPlace({ from, kinds, atFirst }: PlacePart): number[] {
  if (atFirst !== null) return atFirst.map((_, index) => index + 1);
  return kinds.map((_, index) => from + index + 1);
}

/** What some parts say about the lines of a file. */
export const placesIn = (parts: readonly DocumentPart[], file: string): readonly PlacePart[] => parts.flatMap(({ places }) => places.filter((place) => place.file === file));

/** Whether two regions leave out the same. A file that one reading includes further up has the same places in other lines around it. */
const areSameLines = ({ lines: one }: SkippedRegion, { lines: other }: SkippedRegion): boolean =>
  one.size === other.size && [...one].every(([file, lines]) => other.get(file)?.size === lines.size && [...lines].every((line) => other.get(file)?.has(line)));

/** Whether the same is enough for two regions, which it is not where one of its names is set in one reading only. */
const isMetAlike = ({ ways: one }: SkippedRegion, { ways: other }: SkippedRegion): boolean => one.length === other.length && one.every((way, index) => keyOf(way) === keyOf(other[index]));

/**
 * Takes out of a part of a reading what the document has as well: the texts of the lines it shows, unless they can hold
 * an id, and the regions that come up there too.
 */
export const withoutShared: KeepOfPart = (part, beside) => {
  // A part that includes a file many times asks for the same lines each time.
  const known = new Map<string, { readonly places: readonly PlacePart[]; readonly own: Map<number, boolean> }>();
  const isOwn = ({ file, line }: Place): boolean => {
    const { places, own } = known.get(file) ?? { places: placesIn(beside, file), own: new Map<number, boolean>() };
    known.set(file, { places, own });
    let answer = own.get(line);
    if (answer === undefined) {
      const kind = kindIn(places, line);
      answer = !isShown(kind) || NOT_READ_AS_TEXT.has(kind);
      own.set(line, answer);
    }
    return answer;
  };
  const shared = listsByKey(skippedRegionsIn(beside).map((region) => [region.place.from, region] as const));
  const isNew = (region: SkippedRegion): boolean => shared.get(region.place.from)?.some((one) => isSamePlace(one.place, region.place) && isMetAlike(one, region) && areSameLines(one, region)) !== true;
  const isKept = ({ lines }: MarkupText): boolean => lines.some(({ place, text }) => isOwn(place) || mayHoldIds(text));
  return {
    ...part, events: part.events.filter(({ type, place }) => !ONLY_FOR_OWN_LINES.has(type) || isOwn(place)), markup: part.markup.filter((text) => isKept(text)),
    blocks: part.blocks.filter(({ opening }) => isOwn(opening)), readRegions: part.readRegions.filter(({ place }) => isOwn(place)),
    skippedRegions: part.skippedRegions.filter((region) => isNew(region)), forgotten: part.forgotten.filter((region) => isNew(region)),
  };
};

/** The lines that are judged by a reading, and the steps they are in. */
interface Claim {
  readonly lines: Set<number>;
  readonly steps: Set<Step>;
}

/** Some steps of a reading, or of the document where there is none. */
interface Stretch {
  readonly reading: SettingReading | null;
  readonly steps: readonly Step[];
}

/** The same of a reading with other answers. */
interface OtherStretch extends Stretch {
  readonly reading: SettingReading;
}

/** The conditions that are met, with what leaves their lines out, as that can end another one elsewhere. */
const metRegionsIn = ({ steps }: Pick<Stretch, 'steps'>): PlacedRegion[] => steps.flatMap((step) => step.piece.found.readRegions.map((region) => ({ region: asLeftOut(region), step })));

const placeOf = (one: PlacedRegion): string => `${one.region.place.repeat}\t${spotOf(one)}`;

/**
 * Adds the conditions of another reading to those that are known.
 *
 * @param known - The conditions so far.
 * @param found - Those that the other reading does not meet.
 * @returns Those that have come up for the first time, and all with what they need in the other reading.
 */
function withRegions(known: readonly PlacedRegion[], found: readonly PlacedRegion[]): { readonly within: readonly PlacedRegion[]; readonly all: readonly PlacedRegion[] } {
  const again = new Map<string, PlacedRegion>();
  for (const one of found) again.set(placeOf(one), one);
  const before = new Set(known.map((one) => placeOf(one)));
  const within = found.filter((one) => !before.has(placeOf(one)));
  return { within, all: [...known.map((one) => again.get(placeOf(one)) ?? one), ...within] };
}

/** By the number of a line that is looked for, what the conditions around it need, as far as they are known. */
type NeedsOfLines = ReadonlyMap<number, ConditionAnswers>;

/**
 * Adds what some conditions need to what is known of the lines in them.
 *
 * @param conditions - Those that have left the lines out in a reading.
 * @param known - What the lines need so far.
 * @param file - The file of the lines.
 * @param answers - What that reading was told.
 * @returns The same with more needs. A line that had all it needs in that reading is given up, as nothing else is known to show it.
 */
function withNeedsOf(conditions: readonly PlacedRegion[], known: NeedsOfLines, file: string, answers: ConditionAnswers): NeedsOfLines {
  const all = new Map(known);
  for (const { region } of conditions) {
    for (const line of region.lines.get(file) ?? []) {
      const needs = all.get(line);
      if (needs !== undefined) all.set(line, new Map([...region.needs, ...needs]));
    }
  }
  const isGivenUp = (line: number, needs: ConditionAnswers): boolean => {
    const hasNothingNew = needs.size === known.get(line)?.size;
    return hasNothingNew && [...needs].every(([name, answer]) => answers.get(name) === answer);
  };
  return new Map([...all].filter(([line, needs]) => !isGivenUp(line, needs)));
}

/** How a file is looked for that the document does not reach. */
interface FileSearch {
  /** Whether a reading goes on to the end, as what a condition sets can bring the file in further down. */
  readonly isWhole: boolean;
  /** Whether every other condition is tried below one, and not only those within it: the file can need two that stand apart. */
  readonly takesAny: boolean;
}

/** The ways to look for it, one after the other. */
const SEARCHES: readonly FileSearch[] = [{ isWhole: false, takesAny: false }, { isWhole: true, takesAny: false }, { isWhole: true, takesAny: true }];

/** Finds the reading each line of a file is judged by. */
class LineJudge {
  readonly claims = new Map<SettingReading, Claim>();
  /** Whether some answers were not tried, with which a line that is left could be shown. */
  hasMissed = false;
  /** Whether there were too many conditions to look at each by itself. */
  private hasGivenUp = false;
  private inVain = 0;
  /** The readings that show the file as a sample alone, which count for a line only where nothing else shows it. */
  private readonly samples: OtherStretch[] = [];
  private readonly document: Stretch;
  private isRepeated: boolean | null = null;
  private found: LineJudge['candidates'] | null = null;
  private readonly pace = new Pace();
  /** Whether a line is looked for that is more than it is known to be. */
  private isForMore = false;
  /** How much the readings for other files have taken. */
  private readonly workBefore: number;
  private readonly maxWork: number;

  constructor(private readonly file: string, private readonly settings: SettingReadings, private readonly start: ConditionAnswers, private readonly isWanted: LinesWanted | null) {
    this.document = { reading: null, steps: settings.track.steps };
    this.workBefore = isWanted === null ? settings.cost.work : 0;
    this.maxWork = settings.track.read.isLimited || isWanted !== null ? MAX_LINES_APART_AT_LIMIT : MAX_LINES_APART;
  }

  /**
   * Takes out of some lines those that nobody wants to know about.
   *
   * @param lines - The numbers of lines of the file.
   * @returns The rest.
   */
  wantedOf(lines: Set<number>): Set<number> {
    if (this.isWanted === null || lines.size === 0) return lines;
    const all = this.settings.track.linesOf(this.file);
    for (const number of lines) if (!this.isWanted(all.at(number - 1)?.text ?? '', all.at(number)?.text)) lines.delete(number);
    return lines;
  }

  /** Looks for the lines that the document leaves out. */
  *judge(left: Set<number>): Generator<void, void> {
    yield* this.visit(this.document, left);
    yield* this.claimSamples(left);
    yield* this.hasGivenUp || this.isWanted !== null ? this.judgeTogether(left) : this.tryAll(left);
  }

  /** Looks for a file that the document does not reach. */
  *judgeFile(): Generator<void, void> {
    for (const search of SEARCHES) {
      this.inVain = 0;
      const left = yield* this.findFile(this.document, this.regionsIn(this.document).all, search);
      if (left === null) continue;
      yield* this.claimSamples(left);
      return yield* this.tryAll(left);
    }
  }

  /** Tries single conditions first, then mixes of them where one can decide what others leave out. */
  private *tryAll(left: Set<number>): Generator<void, void> {
    yield* this.tryOthers(left, false);
    if (left.size > 0 && (yield* this.settings.canDependOnMixes(this.file, left))) yield* this.tryOthers(left, true);
    yield* this.claimSamples(left);
  }

  /**
   * Looks for lines that what their conditions need does not show, as with it another condition leaves them out. What some
   * other condition needs can show them as well, where the text below that sets the attribute.
   *
   * @param left - The lines.
   * @param takesAny - Whether every other condition is tried below one, and not only those that come up with it, and those that are met as well.
   */
  private *tryOthers(left: Set<number>, takesAny: boolean): Generator<void, void> {
    if (left.size === 0) return;
    const { work } = this.settings.cost;
    const tried = new Set<SettingReading>();
    const conditionsIn = (stretch: Stretch): PlacedRegion[] => [...this.regionsIn(stretch).all, ...(takesAny ? metRegionsIn(stretch) : [])];
    const waiting: { readonly stretch: Stretch; readonly conditions: readonly PlacedRegion[] }[] = [{ stretch: this.document, conditions: conditionsIn(this.document) }];
    for (const { stretch, conditions } of waiting) {
      for (const { region } of conditions) {
        for (const way of region.ways) {
          const answers = answersWith(this.answersOf(stretch), way);
          if (answers === null) continue;
          const reading = this.settings.with(answers, stretch.reading);
          if (tried.has(reading)) continue;
          if (tried.add(reading).size > MAX_TRIES || this.settings.cost.work - work > MAX_LINES_READ) {
            this.hasMissed = true;
            return;
          }
          yield* reading.readTo(null);
          const next = { reading, steps: reading.steps };
          this.claim(next, left);
          if (left.size === 0) return;
          const { all } = withRegions(conditions, conditionsIn(next));
          waiting.push({ stretch: next, conditions: takesAny ? all : conditionsIn(next) });
        }
      }
    }
  }

  private get isSpent(): boolean {
    const { work, bytes } = this.settings.cost;
    this.hasGivenUp ||= work - this.workBefore > this.maxWork || bytes > MAX_BYTES_APART;
    this.hasMissed ||= this.hasGivenUp;
    return this.hasGivenUp;
  }

  /** Whether so many readings in a row have shown nothing that no other one is tried. */
  private get isInVain(): boolean {
    const isInVain = this.inVain >= MAX_IN_VAIN;
    this.hasMissed ||= isInVain;
    return isInVain;
  }

  private answersOf({ reading }: Stretch): ConditionAnswers {
    return reading?.answers ?? this.start;
  }

  /** Reads on behind the place of a condition, with other answers. */
  private *readBehind(answers: ConditionAnswers, { reading: parent }: Stretch, { piece, end }: Step): Generator<void, OtherStretch> {
    const reading = this.settings.with(answers, parent);
    yield* reading.readTo(end);
    return { reading, steps: reading.stepsBetween(piece.start, end) };
  }

  /** The conditions that a stretch does not meet. Those of the document are looked up once for all files. */
  private regionsIn({ reading, steps }: Stretch): PlacedRegions {
    return reading === null ? this.settings.track.regionsLeftOut : new PlacedRegions(steps);
  }

  private placesOf(steps: readonly Step[]): readonly PlacePart[] {
    return steps === this.document.steps ? this.settings.track.placesOf(this.file) : placesIn(steps.map(({ piece }) => piece.found), this.file);
  }

  private get isDocument(): boolean {
    return this.file === this.settings.track.read.text.file;
  }

  /** Whether the file is there at all. */
  private isReached(places: readonly PlacePart[]): boolean {
    return this.isDocument || places.length > 0;
  }

  private *claimSamples(left: Set<number>): Generator<void, void> {
    for (const stretch of this.samples) yield* this.lookFurther(stretch.reading, this.claim(stretch, left, true));
  }

  /**
   * Adds the other places of the file in a reading where one line that is given to it can be more there: a title that a
   * block around the first place shows as text, or a cross reference that a listing shows as it is written.
   */
  private *lookFurther(reading: SettingReading, lines: readonly number[]): Generator<void, void> {
    const claim = this.claims.get(reading);
    if (claim === undefined || lines.length === 0 || !this.canComeAgain) return;
    if (this.linesToBeMore(lines, [...claim.steps]).length === 0) return;
    yield* reading.readTo(null);
    const steps = reading.steps.filter((step) => claim.steps.has(step) || this.placesOf([step]).length > 0);
    claim.steps.clear();
    for (const step of steps) claim.steps.add(step);
  }

  /** The numbers of all lines of the file that can be a title, and of those that can have a cross reference. */
  private get candidates(): { readonly titles: ReadonlySet<number>; readonly references: ReadonlySet<number> } {
    if (this.found !== null) return this.found;
    const all = this.settings.track.linesOf(this.file);
    const numbersOf = (isOne: (line: SourceLine, index: number) => boolean): Set<number> => new Set(all.filter((line, index) => isOne(line, index)).map(({ number }) => number));
    this.found = { titles: numbersOf(({ text }, index) => titleOf(text, all.at(index + 1)?.text) !== null), references: numbersOf(({ text }) => HAS_REFERENCE.test(text)) };
    return this.found;
  }

  /** Whether a block around the include shows the first line of the file as it is written. */
  private startsInBlock({ from, kinds }: PlacePart): boolean {
    const all = this.settings.track.linesOf(this.file);
    const first = kinds.find((kind, index) => {
      const isCommentLine = all.at(from + index)?.text.startsWith('//') !== false;
      return isShown(kind) && kind !== 'blank' && !isCommentLine;
    });
    return NOT_READ_AS_TEXT.has(first);
  }

  /**
   * Those of some lines that can be a title or have a cross reference, but are none and have none in any of some steps. A
   * line that a block of its own file shows as it is written is no more in any other place.
   */
  private linesToBeMore(lines: Iterable<number>, steps: readonly Step[]): readonly number[] {
    const { titles, references } = this.candidates;
    const places = this.placesOf(steps).map((place) => ({ place, isInBlock: this.startsInBlock(place) }));
    const isTextSomewhere = (line: number): boolean => places.some(({ place, isInBlock }) => {
      const kind = kindIn([place], line);
      if (!isShown(kind) || kind === 'attributes') return false;
      return isInBlock || !NOT_READ_AS_TEXT.has(kind);
    });
    const candidates = [...lines].filter((line) => titles.has(line) || references.has(line));
    const wanted = new Set(candidates.filter((line) => isTextSomewhere(line)));
    for (const line of this.linesThatAreMore(wanted, steps)) wanted.delete(line);
    return [...wanted];
  }

  /**
   * Looks for settings that include the file once more, in a place where one of its lines is a title or has a cross
   * reference. Such a line is given to this reading as well.
   *
   * @param shown - The lines the document shows.
   */
  *lookForMore(shown: ReadonlySet<number>): Generator<void, void> {
    const { track } = this.settings;
    if (!track.canComeUpAgain(this.file)) return;
    const wanted = this.wantedOf(new Set([...this.linesToBeMore(shown, this.document.steps), ...[...this.claims.values()].flatMap(({ lines, steps }) => this.linesToBeMore(lines, [...steps]))]));
    this.isForMore = true;
    for (const search of SEARCHES) {
      this.inVain = 0;
      // Two that stand apart are needed only where one gives the name and another one has the include.
      if (wanted.size > 0 && (!search.takesAny || track.hasOtherTargets)) yield* this.findFile(this.document, this.conditionsIn(this.document), search, wanted);
    }
  }

  /** Those of some lines that are a title in some steps, or no title but read for cross references. */
  private linesThatAreMore(left: ReadonlySet<number>, steps: readonly Step[]): readonly number[] {
    const { titles } = this.candidates;
    const found = new Set<number>();
    for (const { from, kinds } of this.placesOf(steps)) {
      for (const [index, kind] of kinds.entries()) {
        const line = from + index + 1;
        if (left.has(line) && (isOfTitle(kind) || (!titles.has(line) && isShown(kind) && !NOT_READ_AS_TEXT.has(kind)))) found.add(line);
      }
    }
    if (found.size === left.size) return [...found];
    // The lines of a verse stand as they are written, and have cross references all the same.
    const texts = steps.flatMap(({ piece }) => piece.found.markup).filter(({ isShown: isOnPage, substitutions }) => isOnPage && substitutions.includes('macros'));
    for (const { lines } of texts) for (const { place: { file, line } } of lines) if (file === this.file && left.has(line) && !titles.has(line)) found.add(line);
    return [...found];
  }

  /** Whether a reading can include the file more than once. */
  private get canComeAgain(): boolean {
    return !this.isDocument && (this.isRepeated ??= this.placesOf(this.document.steps).some(({ repeat }) => repeat > 0) || this.settings.track.canInclude(this.file));
  }

  /** Gives the lines that a reading shows to it, and takes them from those that are left. Returns them. */
  private claim({ reading, steps }: OtherStretch, left: Set<number>, takesSamples = false, places = this.placesOf(steps)): readonly number[] {
    if (!takesSamples && !this.isForMore && !this.isDocument && areSamples(places)) {
      this.samples.push({ reading, steps });
      return [];
    }
    // A blank line at the end of a piece has no kind, and neither has a line behind an excerpt that the piece ends with.
    const isWithin = (line: number): boolean => (this.isDocument ? steps.some(({ piece }) => piece.from < line && line <= piece.to) : places.some(({ from }) => from < line) && this.settings.track.linesOf(this.file).at(line - 1)?.text.trim() === '');
    const isClaimed = (line: number): boolean => {
      const kind = kindIn(places, line);
      return kind === undefined ? isWithin(line) : isShown(kind);
    };
    const shown = this.isForMore ? this.linesThatAreMore(left, steps) : [...left].filter((line) => isClaimed(line));
    if (shown.length === 0) return shown;
    const claim = this.claims.get(reading) ?? { lines: new Set(), steps: new Set() };
    this.claims.set(reading, claim);
    for (const step of steps) claim.steps.add(step);
    for (const line of shown) {
      claim.lines.add(line);
      left.delete(line);
    }
    return shown;
  }

  /** Looks at each condition that leaves out some of the lines, and takes those that a reading shows from them. */
  private *visit(stretch: Stretch, left: Set<number>): Generator<void, void> {
    if (left.size === 0) return;
    const conditions = this.regionsIn(stretch);
    for (const condition of conditions.of(this.file)) {
      const lines = new Set([...(condition.region.lines.get(this.file) ?? [])].filter((line) => left.has(line)));
      if (lines.size === 0) continue;
      if (stretch.reading === null) this.inVain = 0;
      for (const line of lines) left.delete(line);
      yield* this.open(condition, stretch, lines, conditions.behind(condition));
      for (const line of lines) left.add(line);
      if (this.hasGivenUp) return;
    }
  }

  /** Tries what meets a condition, one way after the other in the order its names are written. */
  private *open({ region, step }: PlacedRegion, stretch: Stretch, lines: Set<number>, others: readonly PlacedRegion[]): Generator<void, void> {
    for (const way of region.ways) {
      const answers = answersWith(this.answersOf(stretch), way);
      if (lines.size === 0 || answers === null || this.isInVain) continue;
      if (this.isSpent) return;
      const before = lines.size;
      const inner = yield* this.readBehind(answers, stretch, step);
      yield* this.lookFurther(inner.reading, this.claim(inner, lines));
      // Where the file comes once more, the conditions within this one can be met without another answer.
      for (const other of others.slice(0, MAX_PLACES)) if (lines.size > 0) yield* this.lookFurther(inner.reading, this.claim(yield* this.readBehind(answers, stretch, other.step), lines));
      if (lines.size > 0) yield* this.isReached(this.placesOf(inner.steps)) ? this.visit(inner, lines) : this.findAgain(inner.reading, lines);
      if (lines.size === before) this.inVain++;
    }
  }

  /** Looks for lines in a reading that does not include their file any more where the document does. */
  private *findAgain(reading: SettingReading, lines: Set<number>): Generator<void, void> {
    yield* reading.readTo(null);
    const whole = { reading, steps: reading.steps };
    this.claim(whole, lines);
    if (lines.size > 0) yield* this.findFile(whole, [...this.regionsIn(whole).all, ...this.regionsIn(this.document).all], { isWhole: true, takesAny: true }, lines);
  }

  /** The conditions that can bring the file in. Where it is there already, those that are met can as well, as they set what an include names. */
  private conditionsIn(stretch: Stretch): readonly PlacedRegion[] {
    return [...this.regionsIn(stretch).all, ...(this.isForMore ? metRegionsIn(stretch) : [])].filter(({ region }) => this.settings.track.canInclude(this.file, region));
  }

  /**
   * Looks for the first condition that brings the file in, then for the lines that are left out there, and for those
   * nothing shows there behind the conditions that are left: another one can include the file as well.
   *
   * @param stretch - Where the file is not.
   * @param conditions - Those to try.
   * @param search - How to look.
   * @param wanted - The lines nothing has shown yet, or null as long as the file was nowhere.
   * @param known - All conditions that have come up so far, of which those that are tried are some.
   * @returns Those that nothing shows, or null.
   */
  private *findFile(stretch: Stretch, conditions: readonly PlacedRegion[], search: FileSearch, wanted: Set<number> | null = null, known = conditions): Generator<void, Set<number> | null> {
    let left = wanted;
    for (const { region, step } of conditions) {
      for (const way of region.ways) {
        const answers = answersWith(this.answersOf(stretch), way);
        if (answers === null || this.isInVain) continue;
        if (this.isSpent) return left;
        const before = left?.size;
        const inner = yield* this.readFor(answers, stretch, step, search.isWhole);
        const places = this.placesOf(inner.steps);
        if (places.length > 0) {
          left ??= this.wantedOf(new Set(places.flatMap((place) => linesOfPlace(place))));
          yield* this.lookFurther(inner.reading, this.claim(inner, left));
          yield* this.visit(inner, left);
        }
        // Another place of the file can stand within more conditions than this one.
        if (places.length === 0 || (this.isForMore && left !== null && left.size > 0)) {
          const found = this.conditionsIn(inner);
          this.pace.count(known.length + found.length);
          if (this.pace.isDue()) yield;
          const { within, all } = withRegions(known, found);
          left = yield* this.findFile(inner, search.takesAny ? all : within, search, left, all);
        }
        if (left?.size === before) this.inVain++;
      }
      if (left?.size === 0) break;
    }
    return left;
  }

  private *readFor(answers: ConditionAnswers, stretch: Stretch, step: Step, isWhole: boolean): Generator<void, OtherStretch> {
    if (!isWhole) return yield* this.readBehind(answers, stretch, step);
    const reading = this.settings.with(answers, stretch.reading);
    yield* reading.readTo(null);
    return { reading, steps: reading.steps };
  }

  /** Gives lines to readings that meet many conditions at once. */
  private *judgeTogether(left: Set<number>): Generator<void, void> {
    yield* this.claimFromWholeReadings(left);
    yield* this.meetConditionsAround(left);
  }

  /** Gives lines to the readings of the whole document that are the same for all files, so that a book of many files needs only these. */
  private *claimFromWholeReadings(left: Set<number>): Generator<void, void> {
    if (left.size === 0) return;
    for (const { reading, places } of yield* this.settings.together()) {
      const placesOfFile = places.get(this.file) ?? [];
      this.claim({ reading, steps: reading.steps }, left, false, placesOfFile);
    }
  }

  /**
   * Makes readings for the lines that are left. Each meets all conditions around the first of them, and those around as
   * many others as go together. What they need is found from the outside to the inside, one condition with each reading.
   *
   * @param left - The lines. Those that a reading shows are taken out.
   */
  private *meetConditionsAround(left: Set<number>): Generator<void, void> {
    let needed: NeedsOfLines = new Map([...left].map((line) => [line, new Map()]));
    let last = this.document;
    for (let count = 0; count < MAX_READINGS_TOGETHER || this.settings.cost.work < MAX_LINES_READ_TOGETHER; count++) {
      const conditions = this.conditionsAround(needed, last);
      needed = withNeedsOf(conditions, needed, this.file, this.answersOf(last));
      const answers = needsTogether([...needed.values()].map((needs) => ({ needs })));
      if (answers.size === 0) return;
      const reading = this.settings.with(new Map([...this.start, ...answers]), null);
      yield* this.claimBehind(conditions, reading, left);
      needed = new Map([...needed].filter(([line]) => left.has(line)));
      last = { reading, steps: reading.steps };
    }
  }

  /** The conditions that leave out some of the lines in a reading, which does not name those that the document has as well. */
  private conditionsAround(lines: NeedsOfLines, stretch: Stretch): readonly PlacedRegion[] {
    const inDocument = this.regionsIn(this.document).of(this.file);
    const inReading = stretch.reading === null ? [] : this.regionsIn(stretch).of(this.file);
    return [...inDocument, ...inReading].filter(({ region }) => {
      const linesOfFile = region.lines.get(this.file) ?? [];
      return [...linesOfFile].some((line) => lines.has(line));
    });
  }

  /** Gives lines to a reading that shows them where some conditions stand. */
  private *claimBehind(conditions: readonly PlacedRegion[], reading: SettingReading, left: Set<number>): Generator<void, void> {
    for (const { step } of conditions) {
      // What stands below them can be all of a long book, and there is one such reading for each file.
      yield* reading.readTo(step.end);
      const steps = reading.stepsBetween(step.piece.start, step.end);
      this.claim({ reading, steps }, left);
    }
  }
}

/**
 * Puts some pieces of a reading together.
 *
 * @param reading - One with other answers than the document.
 * @param steps - The pieces to take, in the order they were read.
 * @param judged - The document.
 * @returns The pieces as one reading.
 */
export function structureOfSteps(reading: SettingReading, steps: readonly Step[], { read, reading: document }: JudgedDocument): Pick<ReturnType<typeof joinDocument>, 'lines'> & Reading {
  const joined = joinDocument(read.text.file, null, steps.map(({ piece }) => piece.found), { attributes: document.attributes, shownAttributes: document.shownAttributes, isLimited: false });
  let end: Pick<Reading, 'attributes' | 'shownAttributes'> | null = null;
  const attributesAt = (): Pick<Reading, 'attributes' | 'shownAttributes'> => (end ??= reading.attributesBehind(steps.at(-1)));
  return {
    ...joined, answers: reading.answers,
    get attributes() {
      return attributesAt().attributes;
    },
    get shownAttributes() {
      return attributesAt().shownAttributes;
    },
  };
}

/** The readings of one document in which the lines of its files are judged. */
export class JudgedDocument {
  /** The other readings than that of the document. */
  readonly settings: SettingReadings;
  /** The document as it was found, piece by piece. */
  readonly parts: readonly DocumentPart[];
  private found: DocumentNames | null = null;
  /** By the lines that were wanted, each file. */
  private readonly judged = new Map<LinesWanted | null, Map<string, JudgedFile>>([[null, new Map()]]);
  /** Of each reading the pieces that were put together last. Many small files can stand in the same ones. */
  private readonly joined = new Map<SettingReading, { readonly steps: readonly Step[]; readonly reading: ReturnType<typeof structureOfSteps> }>();

  /**
   * Starts with the document alone.
   *
   * @param read - The document in its pieces.
   * @param reading - The same put together.
   * @param options - What it is read with.
   * @param older - What was kept of an older text.
   * @param keep - Takes out of a part what nobody needs.
   */
  constructor(readonly read: ReadPieces, readonly reading: Reading, options: ReadOptions, older: ReadonlyMap<string, KnownSteps>, keep: KeepOfPart = withoutShared) {
    this.settings = new SettingReadings(read, options, older, keep);
    this.parts = read.pieces.map(({ found }) => found);
  }

  /** The ids of the document. */
  get names(): DocumentNames {
    return (this.found ??= new DocumentNames(this.parts));
  }

  /**
   * Whether the document shows every line of a file, and no condition could show one in another way.
   *
   * @param file - The name of the file.
   */
  showsAll(file: string): boolean {
    return this.reading.lines.get(file)?.every((kind) => isShown(kind)) === true && !this.settings.track.canComeUpAgain(file);
  }

  /**
   * What stands in and around some files in the document.
   *
   * @param files - Their names.
   */
  partOf(files: ReadonlySet<string>): Pick<Reading, 'attributes' | 'events' | 'markup'> {
    if (files.size > 1) return this.reading;
    const parts = this.parts.filter(({ places }) => places.some(({ file }) => files.has(file)));
    return { attributes: this.reading.attributes, events: parts.flatMap(({ events }) => events), markup: parts.flatMap(({ markup }) => markup) };
  }

  /**
   * Finds for each line of a file the reading it is judged by. A line the document shows is judged by the document as its
   * settings make it. One that a condition leaves out is judged by the same settings and what that condition needs, and
   * so on for a condition within it. Nothing else is ever changed, and no other reading counts for the line.
   *
   * @param file - The name of the file.
   * @param isWanted - Which of the lines that the document does not show somebody wants to know about; null for all of them.
   * @returns The readings with their lines. The other lines may be missing.
   */
  *judgeInSteps(file: string, isWanted: LinesWanted | null = null): Generator<void, JudgedFile> {
    const judged = this.judged.get(isWanted) ?? new Map<string, JudgedFile>();
    this.judged.set(isWanted, judged);
    const known = this.judged.get(null)?.get(file) ?? judged.get(file);
    if (known !== undefined) return known;
    yield;
    const { reading: document } = this;
    const judge = new LineJudge(file, this.settings, document.answers, isWanted);
    const shown = new Set<number>();
    const left = new Set<number>();
    let line = 0;
    // In the document itself nothing but its front matter is not read. An excerpt leaves lines out that another include can have.
    const isDocument = file === this.read.text.file;
    for (const kind of document.lines.get(file) ?? []) (isShown(kind) || (isDocument && kind === 'unread') ? shown : left).add(++line);
    yield* document.lines.has(file) ? judge.judge(judge.wantedOf(left)) : judge.judgeFile();
    yield* judge.lookForMore(shown);
    const readings: JudgedLines[] = shown.size === 0 ? [] : [this.shownIn(file, shown)];
    for (const [setting, claim] of judge.claims) {
      const reading = this.readingAround(setting, claim, file);
      readings.push({ setting, reading, lines: claim.lines, headings: headingsAt(this.names.headingsIn(setting, this.parts).ownIn(file), reading, file, claim.lines) });
      yield;
    }
    const found = { readings, leftOut: left, isExact: !judge.hasMissed };
    judged.set(file, found);
    return found;
  }

  /** Puts together what stands in and around some lines of a file, once for all files that stand in the same pieces. */
  private readingAround(setting: SettingReading, { lines, steps: around }: Claim, file: string): Reading {
    const steps = [...around];
    const known = this.joined.get(setting);
    const reading = known?.steps.length === steps.length && known.steps.every((step, index) => step === steps[index]) ? known.reading : structureOfSteps(setting, steps, this);
    this.joined.set(setting, { steps, reading });
    const kinds = reading.lines.get(file) ?? [];
    reading.lines.set(file, kinds);
    for (const line of lines) kinds[line - 1] ??= 'blank';
    return reading;
  }

  /** The reading of the lines the document shows. Only some want to know its titles, for which all in the document get their ids. */
  private shownIn(file: string, lines: ReadonlySet<number>): JudgedLines {
    const { reading } = this;
    let headings: readonly NamedHeading[] | null = null;
    const findHeadings = (): readonly NamedHeading[] => (headings ??= headingsAt(this.names.headingsOf(file), reading, file, lines));
    return { setting: null, reading, lines, get headings() { return findHeadings(); } };
  }
}

const headingsAt = (headings: readonly NamedHeading[], reading: Reading, file: string, lines: ReadonlySet<number>): NamedHeading[] =>
  headings.filter(({ heading: { place } }) => place.file === file && lines.has(place.line) && isFirstTime(reading, place));
