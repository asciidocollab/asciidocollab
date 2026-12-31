import { answersWith, withRegions } from './condition-needs';
import type { ConditionAnswers } from './conditions';
import type { SearchTools } from './condition-search';
import { metRegionsIn, type OtherStretch, type Stretch } from './file-in-readings';
import type { PlacedRegion } from './placed-regions';
import { MAX_LINES_READ, MAX_TRIES } from './read-structure';
import type { SettingReading } from './setting-reading';

/** A reading, and the conditions to try below it. */
interface Branch {
  readonly stretch: Stretch;
  readonly conditions: readonly PlacedRegion[];
}

/**
 * Looks for lines that what their conditions need does not show, as with it another condition leaves them out. What some
 * other condition needs can show them as well, where the text below that sets the attribute.
 */
export class MixSearch {
  private readonly tried = new Set<SettingReading>();
  private readonly workBefore: number;

  /**
   * Gets ready, and tries nothing yet.
   *
   * @param tools - The file, who gets its lines, and who learns that something was missed.
   * @param takesAny - Whether every other condition is tried below one, and not only those that come up with it, and those that are met as well.
   */
  constructor(private readonly tools: SearchTools, private readonly takesAny: boolean) {
    this.workBefore = tools.file.settings.cost.work;
  }

  /**
   * Tries what the conditions of the document need, then that with what those need that are left, and so on.
   *
   * @param left - The lines, from which those that a reading shows are taken.
   */
  *lookFor(left: Set<number>): Generator<void, void> {
    if (left.size === 0) return;
    const { file, claims, budget } = this.tools;
    const waiting: Branch[] = [{ stretch: file.document, conditions: this.conditionsIn(file.document) }];
    // Those that are added on the way come up here as well.
    for (const branch of waiting) {
      for (const answers of this.answersBelow(branch)) {
        const reading = file.settings.with(answers, branch.stretch.reading);
        if (this.tried.has(reading)) continue;
        this.tried.add(reading);
        if (this.isSpent) {
          budget.hasMissed = true;
          return;
        }
        yield* reading.readTo(null);
        const next = { reading, steps: reading.steps };
        claims.claim(next, left);
        if (left.size === 0) return;
        waiting.push(this.branchBelow(branch, next));
      }
    }
  }

  private get isSpent(): boolean {
    return this.tried.size > MAX_TRIES || this.tools.file.settings.cost.work - this.workBefore > MAX_LINES_READ;
  }

  private *answersBelow({ stretch, conditions }: Branch): Generator<ConditionAnswers, void> {
    const known = this.tools.file.answersOf(stretch);
    for (const way of conditions.flatMap(({ region }) => region.ways)) {
      const answers = answersWith(known, way);
      if (answers !== null) yield answers;
    }
  }

  private branchBelow({ conditions }: Branch, stretch: OtherStretch): Branch {
    const found = this.conditionsIn(stretch);
    return { stretch, conditions: this.takesAny ? withRegions(conditions, found).all : found };
  }

  private conditionsIn(stretch: Stretch): PlacedRegion[] {
    return [...this.tools.file.regionsIn(stretch).all, ...(this.takesAny ? metRegionsIn(stretch) : [])];
  }
}
