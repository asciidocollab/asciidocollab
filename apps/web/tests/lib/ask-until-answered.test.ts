import { ApiError } from '@/lib/api/transport';
import { askUntilAnswered } from '@/lib/ask-until-answered';

const OFFLINE = new TypeError('Failed to fetch');

/** Lets every settled promise run, and the time given pass. */
const pass = (ms = 0): Promise<void> => jest.advanceTimersByTimeAsync(ms);

describe('askUntilAnswered', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('asks at once, and not again after an answer', async () => {
    const ask = jest.fn().mockResolvedValue('text');
    const onAnswer = jest.fn();
    askUntilAnswered(ask, onAnswer);
    await pass();
    expect(onAnswer.mock.calls).toEqual([['text']]);
    expect(jest.getTimerCount()).toBe(0);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('doubles the wait after each failure, up to a minute', async () => {
    const asked: number[] = [];
    const start = Date.now();
    const stop = askUntilAnswered(() => {
      asked.push((Date.now() - start) / 1000);
      return Promise.reject(OFFLINE);
    }, jest.fn());
    await pass(185_000);
    expect(asked).toEqual([0, 2, 6, 14, 30, 62, 122, 182]);
    stop();
  });

  it.each([500, 503, 429, 408])('asks again after an answer of %i', async (status) => {
    const ask = jest.fn().mockRejectedValueOnce(new ApiError(status, 'X', 'x')).mockResolvedValue('text');
    const onAnswer = jest.fn();
    askUntilAnswered(ask, onAnswer);
    await pass(1999);
    expect(onAnswer).not.toHaveBeenCalled();
    await pass(1);
    expect(onAnswer).toHaveBeenCalledWith('text');
    expect(jest.getTimerCount()).toBe(0);
  });

  it.each([400, 401, 403, 404])('takes a refusal with %i as final', async (status) => {
    const ask = jest.fn().mockRejectedValue(new ApiError(status, 'X', 'x'));
    askUntilAnswered(ask, jest.fn());
    await pass();
    expect(jest.getTimerCount()).toBe(0);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('does not ask again once stopped while it waits', async () => {
    const ask = jest.fn().mockRejectedValue(OFFLINE);
    const stop = askUntilAnswered(ask, jest.fn());
    await pass();
    stop();
    await pass(120_000);
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['an answer', () => Promise.resolve('late')],
    ['a failure', () => Promise.reject(OFFLINE)],
  ])('ignores %s that comes after it was stopped', async (_case, settle) => {
    const onAnswer = jest.fn();
    askUntilAnswered(settle, onAnswer)();
    await pass();
    expect(onAnswer).not.toHaveBeenCalled();
    expect(jest.getTimerCount()).toBe(0);
  });
});
