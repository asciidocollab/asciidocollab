import { answersWith, withRegions } from './condition-needs';
import type { ConditionAnswers } from './conditions';
import { metRegionsIn, type FileInReadings, type OtherStretch, type Stretch } from './file-in-readings';
import type { PlacePart } from './file-places';
import type { LineClaims } from './line-claims';
import { linesLeftOut, type PlacedRegion } from './placed-regions';
import type { Step } from './reading-way';
import type { SearchBudget } from './search-budget';
import type { SettingReading } from './setting-reading';
import { Pace } from './steps';

/** In how many places a condition is looked at for the same lines, before the conditions within it are tried. */
const MAX_PLACES = 16;

/** How a file is looked for that the document does not reach. */
export interface SearchWay {
  /** Whether a reading goes on to the end, as what a condition sets can bring the file in further down. */
  readonly isWhole: boolean;
  /** Whether every other condition is tried below one, and not only those within it: the file can need two that stand apart. */
  readonly takesAny: boolean;
}

const ANY_WAY: SearchWay = { isWhole: true, takesAny: true };

/** The numbers of the lines a place speaks of: all of the file where it was opened there, or else those with a kind. */
function linesOfPlace({ from, kinds, atFirst }: PlacePart): number[] {
  if (atFirst !== null) return atFirst.map((_, index) => index + 1);
  return kinds.map((_, index) => from + index + 1);
}

/** What all searches for the lines of one file have in common. */
export interface SearchTools {
  /** The file as its readings have it. */
  readonly file: FileInReadings;
  /** Learns which reading shows a line. */
  readonly claims: LineClaims;
  /** Says when to stop. */
  readonly budget: SearchBudget;
}

/** Goes from the outer conditions around some lines to the inner ones, one after the other. */
export class ConditionSearch {
  /** Counts the conditions and lines that are compared. */
  private readonly pace = new Pace();

  /**
   * Gets ready for one file.
   *
   * @param tools - The file, who gets its lines, and how long to look.
   */
  constructor(private readonly tools: SearchTools) {}

  /**
   * Pauses once enough was compared.
   *
   * @param amount - How many conditions or lines are compared next.
   */
  *pause(amount = 1): Generator<void, void> {
    this.pace.count(amount);
    if (this.pace.isDue()) yield;
  }

  /**
   * Looks at each condition that leaves out some of the lines, and takes those that a reading shows from them.
   *
   * @param stretch - Where the lines are left out.
   * @param left - The lines.
   */
  *visit(stretch: Stretch, left: Set<number>): Generator<void, void> {
    if (left.size === 0) return;
    const { file, budget } = this.tools;
    const conditions = file.regionsIn(stretch);
    for (const condition of conditions.around(file.file, left)) {
      yield* this.pause();
      const linesOfFile = linesLeftOut(condition.region, file.file);
      const lines = new Set(linesOfFile.filter((line) => left.has(line)));
      if (lines.size === 0) continue;
      if (stretch.reading === null) budget.startAnew();
      for (const line of lines) left.delete(line);
      yield* new RegionSearch(this.tools, this, stretch, lines).open(condition, conditions.behind(condition));
      for (const line of lines) left.add(line);
      if (budget.hasGivenUp) return;
    }
  }

  /**
   * Looks for the first condition that brings the file in, then for the lines that are left out there, and for those
   * nothing shows there behind the conditions that are left: another one can include the file as well.
   *
   * @param way - How to look.
   * @param stretch - Where the file is not.
   * @param conditions - Those to try.
   * @param wanted - The lines nothing has shown yet, or null as long as the file was nowhere.
   * @returns Those that nothing shows, or null.
   */
  *findFile(
    way: SearchWay,
    stretch: Stretch,
    conditions: readonly PlacedRegion[],
    wanted: Set<number> | null = null,
  ): Generator<void, Set<number> | null> {
    const search = new FileSearch(this.tools, this, way, wanted);
    yield* search.lookBelow(stretch, conditions, conditions);
    return search.left;
  }

  /**
   * The conditions that can bring the file in. Where it is there already, those that are met can as well, as they set
   * what an include names.
   *
   * @param stretch - Where to look for them.
   */
  conditionsIn(stretch: Stretch): readonly PlacedRegion[] {
    const { file, claims } = this.tools;
    const met = claims.isForMore ? metRegionsIn(stretch) : [];
    const { track } = file.settings;
    return [...file.regionsIn(stretch).all, ...met].filter(({ region }) => track.canInclude(file.file, region));
  }
}

/** Looks for the lines that one condition leaves out. */
class RegionSearch {
  constructor(
    private readonly tools: SearchTools,
    private readonly inner: ConditionSearch,
    private readonly stretch: Stretch,
    private readonly lines: Set<number>,
  ) {}

  /** Tries what meets the condition, one way after the other in the order its names are written. */
  *open({ region, step }: PlacedRegion, again: readonly PlacedRegion[]): Generator<void, void> {
    const { file, budget } = this.tools;
    for (const way of region.ways) {
      const answers = answersWith(file.answersOf(this.stretch), way);
      if (this.lines.size === 0 || answers === null || budget.isInVain()) continue;
      if (budget.isSpent()) return;
      const before = this.lines.size;
      yield* this.lookWith(answers, step, again);
      if (this.lines.size === before) budget.noteInVain();
    }
  }

  private *lookWith(answers: ConditionAnswers, step: Step, again: readonly PlacedRegion[]): Generator<void, void> {
    const inner = yield* this.claimBehind(answers, step);
    // Where the file comes once more, the conditions within this one can be met without another answer.
    for (const other of again.slice(0, MAX_PLACES)) {
      if (this.lines.size > 0) yield* this.claimBehind(answers, other.step);
    }
    if (this.lines.size === 0) return;
    yield* this.tools.budget.lookDeeper(() =>
      this.hasFile(inner) ? this.inner.visit(inner, this.lines) : this.findAgain(inner.reading),
    );
  }

  private *claimBehind(answers: ConditionAnswers, step: Step): Generator<void, OtherStretch> {
    const { file, claims } = this.tools;
    const found = yield* file.readBehind(answers, this.stretch, step);
    yield* claims.lookFurther(found.reading, claims.claim(found, this.lines));
    return found;
  }

  private hasFile({ steps }: Stretch): boolean {
    const { file } = this.tools;
    return file.isDocument || file.placesOf(steps).length > 0;
  }

  /** Looks for the lines in a reading that does not include their file any more where the document does. */
  private *findAgain(reading: SettingReading): Generator<void, void> {
    const { file, claims } = this.tools;
    yield* reading.readTo(null);
    const whole = { reading, steps: reading.steps };
    claims.claim(whole, this.lines);
    if (this.lines.size === 0) return;
    const conditions = [...file.regionsIn(whole).all, ...file.regionsIn(file.document).all];
    yield* this.inner.findFile(ANY_WAY, whole, conditions, this.lines);
  }
}

/** Looks for a file in one way. */
class FileSearch {
  constructor(
    private readonly tools: SearchTools,
    private readonly inner: ConditionSearch,
    private readonly way: SearchWay,
    /** The lines nothing has shown yet, or null as long as the file was nowhere. */
    public left: Set<number> | null,
  ) {}

  /**
   * Tries some conditions, and below each of them others.
   *
   * @param stretch - Where the file is not.
   * @param conditions - Those to try.
   * @param known - All conditions that have come up so far, of which those that are tried are some.
   */
  *lookBelow(
    stretch: Stretch,
    conditions: readonly PlacedRegion[],
    known: readonly PlacedRegion[],
  ): Generator<void, void> {
    const { file, budget } = this.tools;
    for (const { region, step } of conditions) {
      for (const way of region.ways) {
        const answers = answersWith(file.answersOf(stretch), way);
        if (answers === null || budget.isInVain()) continue;
        if (budget.isSpent()) return;
        const before = this.left?.size;
        yield* this.lookIn(yield* this.read(answers, stretch, step), known);
        if (this.left?.size === before) budget.noteInVain();
      }
      if (this.left?.size === 0) return;
    }
  }

  private read(answers: ConditionAnswers, stretch: Stretch, step: Step): Generator<void, OtherStretch> {
    const { file } = this.tools;
    return this.way.isWhole ? file.readWhole(answers, stretch) : file.readBehind(answers, stretch, step);
  }

  /** Gives the lines to a reading that shows them, and looks below its other conditions for the rest. */
  private *lookIn(stretch: OtherStretch, known: readonly PlacedRegion[]): Generator<void, void> {
    const { file, claims } = this.tools;
    const places = file.placesOf(stretch.steps);
    if (places.length > 0) {
      this.left ??= claims.wantedOf(new Set(places.flatMap((place) => linesOfPlace(place))));
      yield* claims.lookFurther(stretch.reading, claims.claim(stretch, this.left));
      yield* this.inner.visit(stretch, this.left);
    }
    // Another place of the file can stand within more conditions than this one.
    const canBeMore = claims.isForMore && this.left !== null && this.left.size > 0;
    if (places.length > 0 && !canBeMore) return;
    const found = this.inner.conditionsIn(stretch);
    yield* this.inner.pause(known.length + found.length);
    const { within, all } = withRegions(known, found);
    yield* this.tools.budget.lookDeeper(() => this.lookBelow(stretch, this.way.takesAny ? all : within, all));
  }
}
