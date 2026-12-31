import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as (options: { readonly type: 'major'; readonly execution: 'sync'; readonly flavor: 'last-resort' }) => void;

/** How many collections make a round: code goes after some of them. */
const ROUNDS_TOGETHER = 6;

/** How many rounds there are at most. */
const MAX_ROUNDS = 30;

function heapInUse(): number {
  // This kind also ends the compilations in the background, which hold on to values they have seen. What a test file before
  // this one has left in the process goes in some rounds as well. What is only reachable through a finalizer goes in the
  // next round, and the code of functions that nobody has called for some rounds later.
  let used = Infinity;
  for (let round = 0, isLess = true; isLess && round < MAX_ROUNDS; round++) {
    let now = Infinity;
    for (let again = 0; again < ROUNDS_TOGETHER; again++) {
      collectGarbage({ type: 'major', execution: 'sync', flavor: 'last-resort' });
      const { heapUsed, external } = process.memoryUsage();
      now = heapUsed + external;
    }
    isLess = now < used;
    used = Math.min(used, now);
  }
  return used;
}

/**
 * Measures what a value keeps in memory: the bytes that are free once it is dropped. The load of the machine changes nothing.
 *
 * @param make - Makes the value, and whatever else it needs on the way.
 * @param look - Takes from the value what the test wants to know of it.
 * @returns That and the size.
 */
export function heldInMemory<Value, Seen>(make: () => Value, look: (value: Value) => Seen): { readonly seen: Seen; readonly bytes: number } {
  const held: Value[] = [];
  // In a call of its own, as this one can hold on to what it has touched until it ends.
  const fill = (): Seen => {
    const value = make();
    held.push(value);
    return look(value);
  };
  const seen = fill();
  const all = heapInUse();
  held.length = 0;
  return { seen, bytes: all - heapInUse() };
}
