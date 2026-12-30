import { atOnceOrLater, inOneGo, LONGEST_PIECE, withPauses, workOn } from '@/lib/steps';

/** Work of some steps, each of which takes some time. */
function* work(steps: number, took: () => void): Generator<void, string> {
  for (let step = 0; step < steps; step++) {
    took();
    yield;
  }
  return 'done';
}

describe('work in steps', () => {
  let now = 0;
  const takesFour = (): void => {
    now += 4;
  };

  beforeEach(() => {
    now = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => jest.restoreAllMocks());

  it('is left where its time is over, and goes on there', () => {
    const steps = work(5, takesFour);
    expect(workOn(steps)).toBeNull();
    expect(now).toBe(12);
    expect(workOn(steps, 100)).toEqual({ result: 'done' });
    expect(now).toBe(20);
  });

  it('is done at once where nobody waits', () => {
    expect(inOneGo(work(1000, takesFour))).toBe('done');
  });

  it('is done at once where it is short, and later where it is long', async () => {
    const { signal } = new AbortController();
    expect(atOnceOrLater(work(2, takesFour), signal)).toBe('done');
    const later = atOnceOrLater(work(5, takesFour), signal);
    expect(later).toBeInstanceOf(Promise);
    expect(await later).toBe('done');
    expect(await atOnceOrLater(work(5, takesFour), AbortSignal.abort())).toBeNull();
  });

  it('lets others go first after each piece', async () => {
    const pieces: number[] = [];
    let start = 0;
    const answer = withPauses(work(9, takesFour), new AbortController().signal);
    const others = setInterval(() => {
      pieces.push(now - start);
      start = now;
    }, 0);
    await expect(answer).resolves.toBe('done');
    clearInterval(others);
    expect(pieces.length).toBeGreaterThan(0);
    expect(Math.max(...pieces)).toBeLessThan(3 * LONGEST_PIECE);
  });

  it('stops when nobody wants it any more', async () => {
    const wanted = new AbortController();
    const answer = withPauses(work(1000, takesFour), wanted.signal);
    wanted.abort();
    await expect(answer).resolves.toBeNull();
    expect(now).toBeLessThan(100);
  });
});
