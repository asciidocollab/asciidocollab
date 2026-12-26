/**
 * Finds out whether a comment, a reply or a suggestion is written but not sent. The forms keep their text to
 * themselves and mark their element while they hold any, so whoever is about to take a form away can ask first.
 *
 * @param within - Selector of the part of the page to look in; the whole page when omitted.
 * @returns Whether a form there holds text that would be lost.
 */
export function hasUnsentText(within = ''): boolean {
  return document.querySelector(`${within} [data-unsent]`) !== null;
}

/** The place in the comments panel of the form for a new passage; the next passage replaces it. */
export const PASSAGE_FORM = '[data-passage-form]';

/**
 * Finds the comments and suggestions of the panel under which something is written but not sent, such as a reply.
 *
 * @returns The ids of those whose text would be lost with their card.
 */
export function threadsWithUnsentText(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[data-thread]:has([data-unsent])')].flatMap(({ dataset }) => dataset.thread ?? []);
}

/**
 * Waits until nothing written on the page is unsent any more: sent, cancelled, or gone with its form.
 *
 * @param onGone - Called each time the page changes and holds no unsent text.
 * @returns Stops waiting.
 */
export function watchUnsentText(onGone: () => void): () => void {
  const observer = new MutationObserver(() => {
    if (!hasUnsentText()) onGone();
  });
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['data-unsent'] });
  return () => observer.disconnect();
}
