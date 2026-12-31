import { IndexRuns } from '@/lib/codemirror/index-runs';

/** Runs that end when the test says so, or after some time. */
function runsOf(lasts?: number) {
  const started: { readonly at: number; readonly signal: AbortSignal; readonly end: () => void; readonly fail: () => void }[] = [];
  const runs = new IndexRuns((signal) => new Promise((resolve, reject) => {
    started.push({ at: Date.now(), signal, end: resolve, fail: () => reject(new Error('boom')) });
    if (lasts !== undefined) setTimeout(resolve, lasts);
  }));
  return { runs, started };
}

const pass = (ms: number): Promise<void> => jest.advanceTimersByTimeAsync(ms);

/** What a promise has come to so far. */
function seen<T>(promise: Promise<T>): { value: T | 'waiting' } {
  const state: { value: T | 'waiting' } = { value: 'waiting' };
  void promise.then((value) => {
    state.value = value;
  });
  return state;
}

beforeEach(() => {
  jest.useFakeTimers({ now: 0 });
});
afterEach(() => {
  jest.useRealTimers();
});

describe('the runs that make the index', () => {
  it('start after a pause, and at least each second while nobody pauses', async () => {
    const { runs, started } = runsOf(10);
    runs.ask();
    await pass(249);
    expect(started).toHaveLength(0);
    await pass(1);
    expect(started).toHaveLength(1);
    for (let key = 0; key < 50; key++) {
      runs.ask();
      await pass(100);
    }
    expect(started.length).toBeGreaterThanOrEqual(5);
    expect(started.length).toBeLessThanOrEqual(6);
  });

  it('are followed by exactly one more, at once, when something changed meanwhile', async () => {
    const { runs, started } = runsOf();
    runs.restart();
    runs.ask();
    await pass(300);
    runs.ask();
    await pass(300);
    expect(started).toHaveLength(1);
    started[0].end();
    await pass(0);
    expect(started).toHaveLength(2);
    started[1].end();
    await pass(5000);
    expect(started).toHaveLength(2);
  });

  it('start no more once the page is closed', async () => {
    const { runs, started } = runsOf();
    runs.ask();
    runs.close();
    runs.ask();
    await pass(5000);
    expect(started).toHaveLength(0);
  });

  it('let whoever needs a fresh one wait for one that started later', async () => {
    const { runs, started } = runsOf();
    runs.restart();
    const waits = seen(runs.fresh());
    started[0].end();
    await pass(0);
    expect([started.length, waits.value]).toEqual([2, 'waiting']);
    started[1].end();
    await pass(0);
    expect(waits.value).toBe(true);
    const next = seen(runs.fresh());
    expect(started).toHaveLength(3);
    started[2].end();
    await pass(0);
    expect(next.value).toBe(true);
  });

  it('are given up for another index, and whoever waited goes on with that one', async () => {
    const { runs, started } = runsOf();
    runs.restart();
    const [first, second] = [seen(runs.fresh()), seen(runs.fresh())];
    runs.restart();
    expect(started.map(({ signal }) => signal.aborted)).toEqual([true, false]);
    started[0].end();
    await pass(0);
    expect(first.value).toBe('waiting');
    started[1].end();
    await pass(0);
    expect([first.value, second.value, started.length]).toEqual([true, true, 2]);
  });

  it('go on after one that throws, and tell whoever waited', async () => {
    const { runs, started } = runsOf();
    const waits = seen(runs.fresh());
    runs.ask();
    await pass(250);
    started[0].fail();
    await pass(0);
    expect([waits.value, started.length]).toEqual([false, 2]);
  });

  it('end with the page, and tell whoever waits', async () => {
    const { runs, started } = runsOf();
    const running = seen(runs.fresh());
    const next = seen(runs.fresh());
    runs.ask();
    runs.close();
    started[0].end();
    runs.ask();
    runs.restart();
    await pass(5000);
    expect([running.value, next.value, await runs.fresh()]).toEqual([false, false, false]);
    expect([started.length, started[0].signal.aborted]).toEqual([1, true]);
  });
});
