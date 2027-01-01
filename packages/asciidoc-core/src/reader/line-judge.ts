import { withNeedsOf, type NeedsOfLines } from './condition-needs';
import { ConditionSearch, type SearchTools, type SearchWay } from './condition-search';
import type { ConditionAnswers } from './conditions';
import { FileInReadings, type Stretch } from './file-in-readings';
import { LineClaims } from './line-claims';
import type { LinesWanted } from './lines-wanted';
import { MixSearch } from './mix-search';
import type { PlacedRegion } from './placed-regions';
import type { Reading } from './read-options';
import { MAX_LINES_READ_TOGETHER, MAX_READINGS_TOGETHER, needsTogether } from './read-structure';
import { SearchBudget } from './search-budget';
import type { SettingReading } from './setting-reading';
import type { SettingReadings } from './setting-readings';

/** The ways to look for a file that the document does not reach, one after the other. */
const WAYS: readonly SearchWay[] = [
  { isWhole: false, takesAny: false },
  { isWhole: true, takesAny: false },
  { isWhole: true, takesAny: true },
];

/** Which reading each line is judged by that the document does not show. */
export interface Judgement {
  /** By reading, its lines and where they stand. */
  readonly claims: LineClaims['all'];
  /** Whether all answers were tried that could show a line that is left. */
  readonly isExact: boolean;
}

/** Finds the reading each line of a file is judged by. */
export class LineJudge {
  private readonly tools: SearchTools;
  private readonly conditions: ConditionSearch;

  /**
   * Gets ready for one file.
   *
   * @param name - The name of the file.
   * @param settings - The readings, to which others are added.
   * @param document - The document as its own settings make it.
   * @param isWanted - Which lines somebody wants to know about; null for all of them.
   */
  constructor(
    private readonly name: string,
    private readonly settings: SettingReadings,
    private readonly document: Reading,
    private readonly isWanted: LinesWanted | null,
  ) {
    const file = new FileInReadings(name, settings, document.answers);
    this.tools = {
      file,
      claims: new LineClaims(file, isWanted),
      budget: new SearchBudget(settings, isWanted !== null),
    };
    this.conditions = new ConditionSearch(this.tools);
  }

  /**
   * Looks for the lines that the document leaves out, or for all of a file that it does not reach.
   *
   * @param shown - The lines the document shows.
   * @param left - Those it leaves out. Only the ones that nothing shows stay in it.
   * @returns What was found.
   */
  *judge(shown: ReadonlySet<number>, left: Set<number>): Generator<void, Judgement> {
    const { claims, budget } = this.tools;
    yield* this.document.lines.has(this.name) ? this.judgeLines(claims.wantedOf(left)) : this.judgeFile();
    yield* this.lookForMore(shown);
    return { claims: claims.all, isExact: !budget.hasMissed };
  }

  private *judgeLines(left: Set<number>): Generator<void, void> {
    const { file, claims, budget } = this.tools;
    yield* this.conditions.visit(file.document, left);
    yield* claims.claimSamples(left);
    yield* budget.hasGivenUp || this.isWanted !== null ? this.judgeTogether(left) : this.tryMixes(left);
  }

  private *judgeFile(): Generator<void, void> {
    const { file, claims, budget } = this.tools;
    for (const way of WAYS) {
      budget.startAnew();
      const left = yield* this.conditions.findFile(way, file.document, file.regionsIn(file.document).all);
      if (left === null) continue;
      yield* claims.claimSamples(left);
      yield* this.tryMixes(left);
      return;
    }
  }

  /** Tries single conditions first, then mixes of them where one can decide what others leave out. */
  private *tryMixes(left: Set<number>): Generator<void, void> {
    yield* new MixSearch(this.tools, false).lookFor(left);
    if (left.size > 0 && (yield* this.settings.canDependOnMixes(this.name, left))) {
      yield* new MixSearch(this.tools, true).lookFor(left);
    }
    yield* this.tools.claims.claimSamples(left);
  }

  /**
   * Looks for settings that include the file once more, in a place where one of its lines is a title or has a cross
   * reference. Such a line is given to this reading as well.
   */
  private *lookForMore(shown: ReadonlySet<number>): Generator<void, void> {
    const { track } = this.settings;
    if (!track.canComeUpAgain(this.name)) return;
    const { file, claims, budget } = this.tools;
    const wanted = claims.allToBeMore(shown);
    claims.isForMore = true;
    for (const way of WAYS) {
      budget.startAnew();
      if (wanted.size === 0) return;
      // Two that stand apart are needed only where one gives the name and another one has the include.
      if (way.takesAny && !track.hasOtherTargets) continue;
      yield* this.conditions.findFile(way, file.document, this.conditions.conditionsIn(file.document), wanted);
    }
  }

  /** Gives lines to readings that meet many conditions at once. */
  private *judgeTogether(left: Set<number>): Generator<void, void> {
    yield* this.claimFromWholeReadings(left);
    yield* this.meetConditionsAround(left);
  }

  /** Gives lines to the readings of the whole document that are the same for all files, so that a book of many files needs only these. */
  private *claimFromWholeReadings(left: Set<number>): Generator<void, void> {
    if (left.size === 0) return;
    for (const { reading, placesOf } of yield* this.settings.together()) {
      this.tools.claims.claim({ reading, steps: reading.steps }, left, placesOf(this.name));
    }
  }

  /**
   * Makes readings for the lines that are left. Each meets all conditions around the first of them, and those around as
   * many others as go together. What they need is found from the outside to the inside, one condition with each reading.
   *
   * @param left - The lines. Those that a reading shows are taken out.
   */
  private *meetConditionsAround(left: Set<number>): Generator<void, void> {
    const { file } = this.tools;
    const nothing: ConditionAnswers = new Map();
    let needed: NeedsOfLines = new Map([...left].map((line) => [line, nothing]));
    let last = file.document;
    for (let count = 0; this.mayReadTogether(count); count++) {
      yield* this.conditions.pause(needed.size);
      const conditions = this.conditionsAround(needed, last);
      needed = withNeedsOf(conditions, needed, this.name, file.answersOf(last));
      const answers = needsTogether(new Set(needed.values()));
      if (answers.size === 0) return;
      const reading = this.settings.with(new Map([...file.start, ...answers]), null);
      yield* this.claimBehind(conditions, reading, left);
      needed = new Map([...needed].filter(([line]) => left.has(line)));
      last = { reading, steps: reading.steps };
    }
  }

  private mayReadTogether(count: number): boolean {
    return count < MAX_READINGS_TOGETHER || this.settings.cost.work < MAX_LINES_READ_TOGETHER;
  }

  /** The conditions that leave out some of the lines in a reading, which does not name those that the document has as well. */
  private conditionsAround(lines: NeedsOfLines, stretch: Stretch): readonly PlacedRegion[] {
    const { file } = this.tools;
    const numbers = new Set(lines.keys());
    const inDocument = file.regionsIn(file.document).around(this.name, numbers);
    const inReading = stretch.reading === null ? [] : file.regionsIn(stretch).around(this.name, numbers);
    return [...inDocument, ...inReading];
  }

  /** Gives lines to a reading that shows them where some conditions stand. */
  private *claimBehind(
    conditions: readonly PlacedRegion[],
    reading: SettingReading,
    left: Set<number>,
  ): Generator<void, void> {
    for (const step of new Set(conditions.map((condition) => condition.step))) {
      // What stands below them can be all of a long book, and there is one such reading for each file.
      yield* reading.readTo(step.end);
      const steps = reading.stepsBetween(step.piece.start, step.end);
      yield* this.conditions.pause(left.size);
      this.tools.claims.claim({ reading, steps }, left);
    }
  }
}
