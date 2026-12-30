/** How long work goes on before others have their turn, in milliseconds. */
const TURN_MS = 25;

/** Lets the requests of others run. */
export const othersHaveRun = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * Divides long work into turns.
 *
 * @returns To be called and waited for between two parts of the work. It lets others run whenever a turn is over.
 */
export function inTurns(): () => Promise<void> {
  let start = performance.now();
  return async () => {
    if (performance.now() - start < TURN_MS) return;
    await othersHaveRun();
    start = performance.now();
  };
}
