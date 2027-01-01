import type { SettingReadings } from './setting-readings';

/** After how many readings that show no other line of a region none is tried any more: what shows a line can take any time to find out. */
const MAX_IN_VAIN = 256;

/** After how many lines read, or bytes taken, the conditions that are left are met together and not one by one any more. */
const MAX_LINES_APART = 1_000_000;
const MAX_BYTES_APART = 100_000_000;
/** The same for a document that reaches a limit, of which nothing can be taken over: each condition reads all above it once more. */
const MAX_LINES_APART_AT_LIMIT = 40_000;

/**
 * How many conditions are opened one inside the other. That is more than the files that can include each other (64), each
 * of which can stand in a condition of its own.
 */
const MAX_DEPTH = 100;

/** What the budget asks about the readings of a document. */
export type CountedReadings = Pick<SettingReadings, 'cost'> & { readonly track: { readonly read: { readonly isLimited: boolean } } };

/** Says how long the readings that show the lines of one file may be looked for. */
export class SearchBudget {
  /** Whether some answers were not tried, with which a line that is left could be shown. */
  hasMissed = false;
  /** Whether there were too many conditions to look at each by itself. */
  hasGivenUp = false;
  /** How many conditions are open. */
  private depth = 0;
  /** How many readings in a row have shown nothing. */
  private inVain = 0;
  /** How much the readings for other files have taken. */
  private readonly workBefore: number;
  private readonly maxWork: number;

  /**
   * Starts to count.
   *
   * @param settings - All readings of the document.
   * @param isForSome - Whether somebody wants to know about a few lines only, for which less is enough.
   */
  constructor(private readonly settings: CountedReadings, isForSome: boolean) {
    this.workBefore = isForSome ? 0 : settings.cost.work;
    this.maxWork = settings.track.read.isLimited || isForSome ? MAX_LINES_APART_AT_LIMIT : MAX_LINES_APART;
  }

  /** Starts to count anew how many readings show nothing. */
  startAnew(): void {
    this.inVain = 0;
  }

  /** Notes a reading that has shown nothing. */
  noteInVain(): void {
    this.inVain++;
  }

  /**
   * Tells whether so many readings in a row have shown nothing that no other one is to be tried.
   *
   * @returns True as well once that is noted as something that was missed.
   */
  isInVain(): boolean {
    const isInVain = this.inVain >= MAX_IN_VAIN;
    this.hasMissed ||= isInVain;
    return isInVain;
  }

  /**
   * Opens one more condition inside the others, and closes it once what is looked for in it was found or not. What stands
   * deeper than the limit is not looked for.
   *
   * @param search - Looks for the lines in it.
   */
  *lookDeeper(search: () => Generator<void, void>): Generator<void, void> {
    if (this.depth >= MAX_DEPTH) {
      this.hasMissed = true;
      return;
    }
    this.depth++;
    yield* search();
    this.depth--;
  }

  /**
   * Tells whether the readings have taken so much that no condition is to be looked at by itself any more.
   *
   * @returns True from then on.
   */
  isSpent(): boolean {
    const { work, bytes } = this.settings.cost;
    this.hasGivenUp ||= work - this.workBefore > this.maxWork || bytes > MAX_BYTES_APART;
    this.hasMissed ||= this.hasGivenUp;
    return this.hasGivenUp;
  }
}
