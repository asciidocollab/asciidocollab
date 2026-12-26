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
