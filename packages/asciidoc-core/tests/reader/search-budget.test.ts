import { SearchBudget } from '../../src/reader/search-budget';
import { Pace } from '../../src/reader/steps';

const budget = (): SearchBudget => new SearchBudget({ cost: { linesRead: 0, work: 0, bytes: 0, pace: new Pace() }, track: { read: { isLimited: false } } }, false);

/** Looks as deep as is asked, with a pause at the end, and says how deep that was. */
function depthReached(search: SearchBudget, asked: number): number {
  let reached = 0;
  function* look(): Generator<void, void> {
    reached += 1;
    if (reached < asked) yield* search.lookDeeper(look);
    else yield;
  }
  for (const pause of search.lookDeeper(look)) expect(pause).toBeUndefined();
  return reached;
}

describe('the depth of a search', () => {
  it('reaches what is asked for up to the limit, and says when something deeper is left out', () => {
    const search = budget();
    expect(depthReached(search, 100)).toBe(100);
    expect(search.hasMissed).toBe(false);
    expect(depthReached(search, 101)).toBe(100);
    expect(search.hasMissed).toBe(true);
  });

  it('starts anew for what stands beside it', () => {
    const search = budget();
    expect([1, 2, 3].map(() => depthReached(search, 60))).toEqual([60, 60, 60]);
    expect(search.hasMissed).toBe(false);
  });
});
