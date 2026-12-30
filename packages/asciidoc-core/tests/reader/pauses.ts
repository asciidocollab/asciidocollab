import { Pace } from '../../src/reader/steps';

const { count } = Pace.prototype;

/**
 * Takes all steps of a reading.
 *
 * @param steps - The reading.
 * @returns For each step, how many lines and blocks were read in it, or what takes as long.
 */
export function workInSteps(steps: Generator<unknown, unknown>): number[] {
  let done = 0;
  const counting = jest.spyOn(Pace.prototype, 'count').mockImplementation(function counted(this: Pace, amount = 1) {
    done += amount;
    Reflect.apply(count, this, [amount]);
  });
  try {
    const work: number[] = [];
    for (let isDone = false; !isDone; done = 0) {
      isDone = steps.next().done === true;
      work.push(done);
    }
    return work;
  } finally {
    counting.mockRestore();
  }
}
