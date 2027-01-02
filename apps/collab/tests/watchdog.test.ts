import { startConnectionChecks, startOrphanedRoomWatchdog } from '../src/watchdog';

const INTERVAL_MS = 100;

/** Runs the watchdog over what each look finds in turn, and tells which rooms it ended after each. */
async function endedAfterEach(looks: readonly (readonly string[])[]): Promise<string[][]> {
  const findDeleted = jest.fn<Promise<readonly string[]>, []>();
  for (const found of looks) findDeleted.mockResolvedValueOnce(found);
  const end = jest.fn(async (rooms: readonly string[]) => rooms.length);
  const timer = startOrphanedRoomWatchdog({ findDeleted, end }, INTERVAL_MS);
  await jest.advanceTimersByTimeAsync(INTERVAL_MS * looks.length);
  clearInterval(timer);
  expect(findDeleted.mock.calls).toEqual(looks.map(() => []));
  return end.mock.calls.map(([rooms]) => [...rooms]);
}

describe('the watchdog of rooms without a document', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('ends the sessions of a room whose document is gone at two looks in a row', async () => {
    expect(await endedAfterEach([['p/gone'], ['p/gone', 'p/new'], ['p/new']])).toEqual([[], ['p/gone'], ['p/new']]);
  });

  it('leaves a room alone whose document is back at the next look', async () => {
    expect(await endedAfterEach([['p/demo'], [], ['p/demo']])).toEqual([[], [], []]);
  });
});

describe('the regular check of open connections', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('asks once in each interval, and not again while a round still runs', async () => {
    const rounds: (() => void)[] = [];
    const checkAll = jest.fn(() => new Promise<number>((resolve) => { rounds.push(() => resolve(0)); }));
    const timer = startConnectionChecks({ checkAll }, INTERVAL_MS);
    await jest.advanceTimersByTimeAsync(INTERVAL_MS * 3);
    expect(checkAll).toHaveBeenCalledTimes(1);

    rounds[0]();
    await jest.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(checkAll).toHaveBeenCalledTimes(2);
    clearInterval(timer);
  });
});
