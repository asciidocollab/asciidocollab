export { inOneGo } from '@asciidocollab/asciidoc-core';

/** How long one piece of work may keep the page from an answer to a key, in ms. */
export const LONGEST_PIECE = 10;

/** What work has come to. */
export interface Finished<Result> {
  /** What it found. */
  readonly result: Result;
}

/**
 * Goes on with work that can be left at some places.
 *
 * @param steps - The work, which stops at each place where it can be left.
 * @param limit - For how long, in ms. The step that is going then is still finished.
 * @returns What it found, or null when it is not finished yet.
 */
export function workOn<Result>(steps: Generator<unknown, Result>, limit = LONGEST_PIECE): Finished<Result> | null {
  const end = performance.now() + limit;
  for (;;) {
    const step = steps.next();
    if (step.done === true) return { result: step.value };
    if (performance.now() >= end) return null;
  }
}

/** Lets what waits for the page go first, such as a key. */
export const pause = (): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, 0);
});

/**
 * Does short work at once, so that nobody notices it, and longer work in pieces.
 *
 * @param steps - The work.
 * @param signal - Says that nobody wants it any more.
 * @returns What it found, or a promise of that where it takes longer, which gives null when it was given up.
 */
export function atOnceOrLater<Result>(steps: Generator<unknown, Result>, signal: AbortSignal): Result | Promise<Result | null> {
  const finished = workOn(steps);
  return finished === null ? pause().then(() => withPauses(steps, signal)) : finished.result;
}

/**
 * Does some work in pieces, between which the page can answer a key.
 *
 * @param steps - The work.
 * @param signal - Says that nobody wants it any more.
 * @returns What it found, or null when it was given up.
 */
export async function withPauses<Result>(steps: Generator<unknown, Result>, signal: Pick<AbortSignal, 'aborted'>): Promise<Result | null> {
  while (!signal.aborted) {
    // A page nobody sees has no keys to answer, and the browser makes each of its pauses a second long.
    const finished = workOn(steps, globalThis.document?.visibilityState === 'hidden' ? Infinity : LONGEST_PIECE);
    if (finished !== null) return finished.result;
    await pause();
  }
  return null;
}
