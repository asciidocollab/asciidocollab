'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** How long a movement holds still before its value is written, in ms. */
export const ADJUSTMENT_PAUSE_MS = 400;

/** One movement of a control, such as a drag or a key held down, which gives many values in a moment. */
export interface AdjustmentControl<Value> {
  /** The value the control shows while the movement goes on, before it is written. */
  readonly pending: Value | undefined;
  /**
   * Take the next value of the movement.
   *
   * @param value - The value to show now, and to write when the movement ends or pauses.
   */
  readonly adjust: (value: Value) => void;
  /** End the movement and write its value. */
  readonly end: () => void;
}

/**
 * Turn the many values of one movement into few writes.
 *
 * A drag must not flood the file, the sample and the colleagues. Its value is written when it ends, or
 * when it holds still for a moment, and every write of the movement has the same symbol, so that they
 * can be undone together.
 *
 * @param write - Writes a value.
 * @returns What the control calls, and the value it shows meanwhile.
 */
export function useAdjustment<Value>(write: (value: Value, adjustment: symbol) => void): AdjustmentControl<Value> {
  const [pending, setPending] = useState<{ readonly value: Value }>();
  const latestWrite = useRef(write);
  latestWrite.current = write;
  const movement = useRef<{ symbol: symbol; waiting?: { readonly value: Value }; timer?: ReturnType<typeof setTimeout> }>(undefined);

  const flush = useCallback(() => {
    const { current } = movement;
    if (current === undefined) return;
    clearTimeout(current.timer);
    const { waiting } = current;
    current.waiting = undefined;
    setPending(undefined);
    if (waiting !== undefined) latestWrite.current(waiting.value, current.symbol);
  }, []);

  const end = useCallback(() => {
    flush();
    movement.current = undefined;
  }, [flush]);

  const adjust = useCallback(
    (value: Value) => {
      movement.current ??= { symbol: Symbol('adjustment') };
      clearTimeout(movement.current.timer);
      movement.current.waiting = { value };
      movement.current.timer = setTimeout(flush, ADJUSTMENT_PAUSE_MS);
      setPending({ value });
    },
    [flush],
  );

  // A control can go away in the middle of a movement, for example when its popup closes.
  useEffect(() => end, [end]);

  return useMemo(() => ({ pending: pending?.value, adjust, end }), [pending, adjust, end]);
}
