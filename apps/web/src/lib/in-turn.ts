/** Starts some work as soon as there is room for it. */
export type InTurn = <Result>(work: () => Promise<Result>) => Promise<Result>;

/**
 * Lets only so many pieces of work run at the same time.
 *
 * @param mostAtOnce - How many.
 * @returns What starts the work, in the order in which it was asked for.
 */
export function inTurnOf(mostAtOnce: number): InTurn {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async (work) => {
    if (running >= mostAtOnce) await new Promise<void>((resolve) => { waiting.push(resolve); });
    else running += 1;
    try {
      return await work();
    } finally {
      // Who comes next takes the place over.
      const next = waiting.shift();
      if (next === undefined) running -= 1;
      else next();
    }
  };
}
