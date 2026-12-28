'use client';

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';

/** How long a movement holds still before its value is written, in ms. */
export const ADJUSTMENT_PAUSE_MS = 400;

/** One movement of a control, such as a drag or a key held down, which gives many values in a moment. */
export interface AdjustmentControl<Value> {
  /** The value the control shows while the movement goes on, before it is written. */
  readonly pending: Value | undefined;
  /** The movement `pending` belongs to. A value given in its place is written with it, as the rest of the movement. */
  readonly movement: symbol | undefined;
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
 * @param write - Writes a value. The one from before the values that were not written yet is called.
 * @returns What the control calls, and the value it shows meanwhile.
 */
export function useAdjustment<Value>(write: (value: Value, adjustment: symbol) => void): AdjustmentControl<Value> {
  const [pending, setPending] = useState<{ readonly value: Value; readonly symbol: symbol }>();
  const latestWrite = useRef(write);
  latestWrite.current = write;
  const movement = useRef<{ symbol: symbol; waiting?: { readonly value: Value; readonly write: typeof write }; timer?: ReturnType<typeof setTimeout> }>(undefined);

  const flush = useCallback(() => {
    const { current } = movement;
    if (current === undefined) return;
    clearTimeout(current.timer);
    const { waiting } = current;
    current.waiting = undefined;
    setPending(undefined);
    if (waiting !== undefined) waiting.write(waiting.value, current.symbol);
  }, []);

  const end = useCallback(() => {
    flush();
    movement.current = undefined;
  }, [flush]);

  const adjust = useCallback(
    (value: Value) => {
      movement.current ??= { symbol: Symbol('adjustment') };
      clearTimeout(movement.current.timer);
      // The function of the moment at which these values began knows what they are to replace. A colleague
      // can have changed it since.
      movement.current.waiting = { value, write: movement.current.waiting?.write ?? latestWrite.current };
      movement.current.timer = setTimeout(flush, ADJUSTMENT_PAUSE_MS);
      setPending({ value, symbol: movement.current.symbol });
    },
    [flush],
  );

  // A control can go away in the middle of a movement, for example when its popup closes. This is before the effects
  // of what it is in end, so that there still is a file to write to.
  useLayoutEffect(() => end, [end]);

  return useMemo(() => ({ pending: pending?.value, movement: pending?.symbol, adjust, end }), [pending, adjust, end]);
}
