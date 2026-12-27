import type { MouseEvent } from 'react';

/**
 * Whether a click inside a card was on something that does more than select it, or in a menu it opened. Selecting a
 * card again takes the editor back to its passage, which someone working in the card has not asked for.
 *
 * @param event - The click, as the card's own element receives it.
 * @returns True for a button or link in the card, and for whatever the card shows outside its own element.
 */
export function onControl({ target, currentTarget }: MouseEvent<HTMLElement>): boolean {
  return target instanceof Element && (!currentTarget.contains(target) || target.closest('button, a') !== null);
}
