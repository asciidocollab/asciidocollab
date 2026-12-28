'use client';

import { useCallback, useLayoutEffect, useRef, type RefObject } from 'react';

const CAN_HAVE_FOCUS = 'button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])';

/** Where the focus is, or was before it went to a menu, a list or a dialog of the same control. */
interface Place {
  readonly target: HTMLElement;
  /** What the focus can go to before the target, in the order of the page. */
  readonly before: readonly HTMLElement[];
  /** Whether the member has moved on since. */
  isLeft: boolean;
}

/** What an element needs to keep the place of the focus in it. */
export interface FocusPlace {
  /** The element. */
  readonly root: RefObject<HTMLDivElement | null>;
  /**
   * Take note of what has got the focus.
   *
   * @param target - What the focus event is about.
   * @returns The target, or undefined when it is elsewhere in the page, as a menu is.
   */
  readonly enter: (target: Element) => HTMLElement | undefined;
  /** Take note that the focus went away. A menu of the element that gets it calls `enter` right after. */
  readonly leave: () => void;
}

/**
 * Keep the place of a member who works with the keyboard. A button can go away when it is pressed, and with it
 * the focus, which would leave the member at the top of the page. It goes to what is right before instead.
 *
 * @param isPaused - Whether nothing in the element can have the focus for now. What had it gets it back afterwards.
 * @returns What the element calls.
 */
export function useFocusPlace(isPaused: boolean): FocusPlace {
  const root = useRef<HTMLDivElement>(null);
  const place = useRef<Place>(undefined);
  const wasPaused = useRef(isPaused);
  useLayoutEffect(() => {
    const isBack = wasPaused.current && !isPaused;
    wasPaused.current = isPaused;
    const { current } = place;
    if (isPaused || current === undefined || current.isLeft || document.activeElement !== document.body) return;
    if (current.target.isConnected) {
      if (isBack) current.target.focus({ preventScroll: true });
      return;
    }
    for (const element of current.before.toReversed()) {
      element.focus();
      if (document.activeElement === element) return;
    }
  });
  const enter = useCallback((target: Element) => {
    if (place.current !== undefined) place.current.isLeft = false;
    if (!(target instanceof HTMLElement) || root.current?.contains(target) !== true) return undefined;
    const all = [...root.current.querySelectorAll<HTMLElement>(CAN_HAVE_FOCUS)];
    place.current = { target, before: all.slice(0, Math.max(0, all.indexOf(target))), isLeft: false };
    return target;
  }, []);
  const leave = useCallback(() => {
    if (place.current !== undefined) place.current.isLeft = true;
  }, []);
  return { root, enter, leave };
}
