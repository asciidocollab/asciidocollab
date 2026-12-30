import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const collectGarbage = runInNewContext('gc') as (options: { readonly type: 'major'; readonly execution: 'sync'; readonly flavor: 'last-resort' }) => void;

function heapInUse(): number {
  // This kind also ends the compilations in the background, which hold on to values they have seen. What is only reachable
  // through a finalizer goes in the second round.
  for (let round = 0; round < 2; round++) collectGarbage({ type: 'major', execution: 'sync', flavor: 'last-resort' });
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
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
