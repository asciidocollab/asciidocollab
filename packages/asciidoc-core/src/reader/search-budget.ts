import type { SettingReadings } from './setting-readings';

/** After how many readings that show no other line of a region none is tried any more: what shows a line can take any time to find out. */
const MAX_IN_VAIN = 256;

/** After how many lines read, or bytes taken, the conditions that are left are met together and not one by one any more. */
const MAX_LINES_APART = 1_000_000;
const MAX_BYTES_APART = 100_000_000;
/** The same for a document that reaches a limit, of which nothing can be taken over: each condition reads all above it once more. */
const MAX_LINES_APART_AT_LIMIT = 40_000;

/** Says how long the readings that show the lines of one file may be looked for. */
export class SearchBudget {
  /** Whether some answers were not tried, with which a line that is left could be shown. */
  hasMissed = false;
  /** Whether there were too many conditions to look at each by itself. */
  hasGivenUp = false;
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
  constructor(private readonly settings: SettingReadings, isForSome: boolean) {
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
