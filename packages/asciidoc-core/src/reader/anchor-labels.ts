/**
 * The anchors in a text that Asciidoctor finds while it reads the blocks. Their ids are taken for the titles below, and
 * the references in their labels are replaced ahead of all others in the text, so that a `{set:}` or a counter in one
 * counts for the conditions below it.
 */

import { rangeAt } from './passthroughs';
import { behindCharacter } from './source-line';
import { nextOf, type Range } from './stretches';

const LEADING_ANCHOR = /^\[\[([\p{Alphabetic}_:][\p{Alphabetic}\p{N}\p{Pc}\-:.]*)(?:(,)|(?=\]\]))/u;
const ANCHOR_START = /(?<![\\[])\[\[([\p{Alphabetic}_:][\p{Alphabetic}\p{N}\p{Pc}\-:.]*)(,)?|(?<!\\)(anchor):(?=[\p{Alphabetic}_:])/gu;
/** What the id of an anchor macro ends before. */
const NOT_IN_AN_ID = /[^\p{Alphabetic}\p{N}\p{Pc}\-:.]/gu;

/** An anchor in a text. */
export interface TextAnchor {
  /** What a cross reference names. */
  readonly id: string;
  /** The text in its place, empty without one. */
  readonly label: string;
}

const BIBLIOGRAPHY_ANCHOR = /^\[{3}([\p{Alphabetic}_:][\p{Alphabetic}\p{N}\p{Pc}\-:.]*)(?:(,)|\]{3})/u;
const CLOSING_PAIR = /\]\]/g;
const CLOSING_BRACKET = /(?<!\\)\]/g;

/** The label behind a comma. The blanks in front of it do not count, unless there is nothing else. */
const labelOf = (written: string): string => written.replace(/^ +(?=.)/, '');

/**
 * The label of the anchor a list item, a term or a cell starts with (`LeadingInlineAnchorRx`).
 *
 * @param text - The first line of it.
 * @returns The anchor and what stands behind it; null where there is none.
 */
export function leadingAnchorOf(text: string): TextAnchor & { readonly behind: string } | null {
  const start = text.startsWith('[[') ? LEADING_ANCHOR.exec(text) : null;
  if (start === null) return null;
  const from = start[0].length;
  const close = text.indexOf(']]', start[2] === undefined ? from : from + 1);
  return close === -1 ? null : { id: start[1], label: labelOf(text.slice(from, close)), behind: text.slice(close + 2) };
}

/**
 * The id of an entry in a bibliography (`InlineBiblioAnchorRx`).
 *
 * @param text - The first line of the item.
 * @returns The id between three brackets that it starts with, or null.
 */
export function bibliographyIdOf(text: string): string | null {
  const [found, id, comma] = BIBLIOGRAPHY_ANCHOR.exec(text) ?? [];
  return found === undefined || (comma !== undefined && !text.includes(']]]', found.length + 1)) ? null : id;
}

/**
 * All anchors in a line of a paragraph (`InlineAnchorScanRx`).
 *
 * @param text - The line.
 * @returns The anchors, from left to right, each with where its label is written.
 */
export function anchorsIn(text: string): Array<TextAnchor & { readonly written: Range }> {
  const anchors: Array<TextAnchor & { readonly written: Range }> = [];
  if (!text.includes('[[') && !text.includes('anchor:')) return anchors;
  const closingPair = nextOf(text, CLOSING_PAIR);
  const closingBracket = nextOf(text, CLOSING_BRACKET);
  const endOfId = nextOf(text, NOT_IN_AN_ID);
  // An anchor right behind another one is not seen, as the pattern takes the character before it as well.
  let lastEnd = -1;
  ANCHOR_START.lastIndex = 0;
  for (let start = ANCHOR_START.exec(text); start !== null; start = ANCHOR_START.exec(text)) {
    if (start.index === lastEnd) continue;
    const from = start.index + start[0].length;
    const [, inBrackets, comma, macro] = start;
    const bracket = macro === undefined ? undefined : endOfId(from)?.[0];
    let closed: Range | undefined;
    if (macro === undefined) {
      if (comma !== undefined) closed = closingPair(from + 1);
      else if (/^ ?\]\]/.test(text.slice(from, from + 3))) closed = closingPair(from);
    } else if (bracket !== undefined && text[bracket] === '[') closed = closingBracket(bracket + 1);
    if (closed === undefined) continue;
    const [close, end] = closed;
    lastEnd = end;
    ANCHOR_START.lastIndex = Math.max(end, behindCharacter(text, start.index));
    if (bracket === undefined) {
      anchors.push({
        id: inBrackets,
        label: comma === undefined ? '' : labelOf(text.slice(from, close)).replace(/(?<=.) $/, ''),
        written: [from, close],
      });
    } else {
      anchors.push({
        id: text.slice(from, bracket),
        label: text.slice(bracket + 1, close).replaceAll(String.raw`\]`, ']'),
        written: [bracket + 1, close],
      });
    }
  }
  return anchors;
}

const FOOTNOTE = /(?<!\\)footnote(?:ref:|:[\p{Alphabetic}\p{N}\p{Pc}-]*)\[/gu;

/**
 * Finds the texts of footnotes and the labels of anchors. Where the macros of a text come ahead of its references, those
 * in here are not replaced with the others.
 *
 * @param text - What holds them.
 * @returns From where to where each goes, from left to right.
 */
export function takenByMacros(text: string): Range[] {
  const closing = nextOf(text, CLOSING_BRACKET);
  const taken: Range[] = [];
  for (const { index, 0: opened } of text.matchAll(FOOTNOTE)) {
    const from = index + opened.length;
    const to = closing(from)?.[0];
    if (to !== undefined && from >= (taken.at(-1)?.[1] ?? 0)) taken.push([from, to]);
  }
  const isInNote = ([from]: Range): boolean => rangeAt(taken, from) !== -1;
  return [...taken, ...anchorsIn(text).map(({ written }) => written).filter((range) => !isInNote(range))].toSorted(([one], [other]) => one - other);
}
