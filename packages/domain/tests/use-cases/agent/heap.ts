import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const collectGarbage: () => void = runInNewContext('gc');

function bytesInUse(): number {
  // What is only reachable through a finalizer goes in the second round.
  collectGarbage();
  collectGarbage();
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}

/**
 * Measures what something keeps in memory. The load of the machine changes nothing.
 *
 * @param drop - Lets go of it.
 * @returns How many bytes are free afterwards that were not before.
 */
export function freedBy(drop: () => void): number {
  const before = bytesInUse();
  drop();
  return before - bytesInUse();
}
