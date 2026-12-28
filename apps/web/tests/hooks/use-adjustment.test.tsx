import { act, renderHook } from '@testing-library/react';
import { ADJUSTMENT_PAUSE_MS, useAdjustment } from '@/hooks/use-adjustment';

function start() {
  const write = jest.fn<void, [number, symbol]>();
  return { write, ...renderHook(() => useAdjustment(write)) };
}

describe('useAdjustment', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('shows every value of a movement and writes the last one when it ends', () => {
    const { write, result } = start();
    act(() => result.current.adjust(1));
    act(() => result.current.adjust(2));
    expect(result.current.pending).toBe(2);
    expect(write).not.toHaveBeenCalled();
    act(() => result.current.end());
    expect(write.mock.calls).toEqual([[2, expect.any(Symbol)]]);
    expect(result.current.pending).toBeUndefined();
  });

  it('writes when the movement holds still, with the same symbol until it ends', () => {
    const { write, result } = start();
    act(() => result.current.adjust(1));
    act(() => jest.advanceTimersByTime(ADJUSTMENT_PAUSE_MS - 1));
    expect(write).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(1));
    act(() => result.current.adjust(2));
    act(() => result.current.end());
    act(() => result.current.adjust(3));
    act(() => result.current.end());
    expect(write.mock.calls.map(([value]) => value)).toEqual([1, 2, 3]);
    const [first, second, third] = write.mock.calls.map(([, symbol]) => symbol);
    expect(second).toBe(first);
    expect(third).not.toBe(first);
  });

  it('writes nothing more when a movement ends after its last value was written, or without one', () => {
    const { write, result } = start();
    act(() => result.current.end());
    act(() => result.current.adjust(1));
    act(() => jest.advanceTimersByTime(ADJUSTMENT_PAUSE_MS));
    act(() => result.current.end());
    act(() => jest.runAllTimers());
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('writes with the function there was when the movement began, or began again after a pause', () => {
    const [first, second] = [jest.fn(), jest.fn()];
    const { result, rerender } = renderHook(({ write }) => useAdjustment<number>(write), { initialProps: { write: first } });
    act(() => result.current.adjust(1));
    rerender({ write: second });
    act(() => result.current.adjust(2));
    act(() => jest.advanceTimersByTime(ADJUSTMENT_PAUSE_MS));
    act(() => result.current.adjust(3));
    act(() => result.current.end());
    expect([first.mock.calls, second.mock.calls].map((calls) => calls.map(([value]) => value))).toEqual([[2], [3]]);
  });

  it('writes what is waiting when the control goes away', () => {
    const { write, result, unmount } = start();
    act(() => result.current.adjust(5));
    unmount();
    expect(write).toHaveBeenCalledWith(5, expect.any(Symbol));
  });
});
