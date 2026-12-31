/** After how many lines, or as much other work, something else may run. */
export const LINES_IN_STEP = 4000;

/** Counts what a reading does, to say when it is time for a pause. */
export class Pace {
  private done = 0;

  /**
   * Adds a line, a block or a cell.
   *
   * @param amount - How many of them take about as long as what was done.
   */
  count(amount = 1): void {
    this.done += amount;
  }

  /** Whether enough was done since the last time this said so. */
  isDue(): boolean {
    if (this.done < LINES_IN_STEP) return false;
    this.done = 0;
    return true;
  }
}

/**
 * Does something to many lines, with a pause after some thousand of them each.
 *
 * @param lines - All of them.
 * @param pace - Counts them where they are more than one step takes.
 * @param read - What is done to some of them.
 */
export function* inParts<Line>(lines: readonly Line[], pace: Pace, read: (part: readonly Line[]) => void): Generator<void, void> {
  if (lines.length <= LINES_IN_STEP) {
    read(lines);
    return;
  }
  for (let from = 0; from < lines.length; from += LINES_IN_STEP) {
    const part = lines.slice(from, from + LINES_IN_STEP);
    pace.count(part.length);
    if (pace.isDue()) yield;
    read(part);
  }
}

/** Takes all steps at once. */
export function inOneGo<Result>(steps: Generator<unknown, Result>): Result {
  let step = steps.next();
  while (step.done !== true) step = steps.next();
  return step.value;
}

/** What is there already, as if it had taken steps to find it. */
export function* inNoSteps<Result>(result: Result): Generator<void, Result> {
  yield* [];
  return result;
}
