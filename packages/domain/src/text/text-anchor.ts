import type { TextRange } from '@asciidocollab/asciidoc-core';
import type { EditAnchor } from '../ports/storage/collaborative-document-service';
import { findLineEdits, type TextEdit } from './carry-over';

/**
 * Builds the table a passage is searched with: for each of its beginnings, how long its longest shorter
 * beginning is that it also ends with.
 */
function borders(passage: string): Int32Array {
  const table = new Int32Array(passage.length);
  let matched = 0;
  for (let at = 1; at < passage.length; at += 1) {
    const code = passage.codePointAt(at);
    while (matched > 0 && passage.codePointAt(matched) !== code) matched = table[matched - 1];
    if (passage.codePointAt(matched) === code) matched += 1;
    table[at] = matched;
  }
  return table;
}

/**
 * Finds where the n-th occurrence of a passage is; occurrences do not overlap. The search reads the text
 * once (Knuth, Morris and Pratt), whatever the passage: the engine's own search falls back to comparing
 * the whole passage at every character for some, which an agent could choose.
 */
function rangeOfOccurrence(text: string, passage: string, n: number): TextRange | null {
  if (passage === '' || n < 1 || n > text.length / passage.length) return null;
  const table = borders(passage);
  let matched = 0;
  let found = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.codePointAt(at);
    while (matched > 0 && passage.codePointAt(matched) !== code) matched = table[matched - 1];
    if (passage.codePointAt(matched) === code) matched += 1;
    if (matched < passage.length) continue;
    found += 1;
    if (found === n) return { from: at + 1 - passage.length, to: at + 1 };
    matched = 0;
  }
  return null;
}

/**
 * The places of one text an agent can name: lines and occurrences of a passage. Lines are
 * listed once, on first use, so that resolving many anchors costs little more than one.
 */
export class TextPlaces {
  private lineStarts: number[] | null = null;

  /** @param text - The text at the version the agent names places in, line breaks as `\n`. */
  constructor(private readonly text: string) {}

  /**
   * Resolves the place an agent names. Lines end before the line break of their last line.
   *
   * @param anchor - The place as named.
   * @returns The characters it covers, or null when there is no such place.
   */
  resolve(anchor: EditAnchor): TextRange | null {
    return anchor.kind === 'lines' ? this.rangeOfLines(anchor.from, anchor.to) : rangeOfOccurrence(this.text, anchor.text, anchor.n);
  }

  /**
   * Tells which line a character is in.
   *
   * @param offset - The character's offset, up to the text's length.
   * @returns The line, from 1; a line break belongs to the line it ends.
   */
  lineAt(offset: number): number {
    const starts = this.starts();
    let low = 0;
    let high = starts.length;
    while (high - low > 1) {
      const middle = (low + high) >>> 1;
      if (starts[middle] <= offset) low = middle;
      else high = middle;
    }
    return low + 1;
  }

  /** Finds the characters of lines `first` to `last`, without the last one's line break. */
  private rangeOfLines(first: number, last: number): TextRange | null {
    const starts = this.starts();
    if (first < 1 || last < first || last > starts.length) return null;
    return { from: starts[first - 1], to: last === starts.length ? this.text.length : starts[last] - 1 };
  }

  /** Lists where each line starts. */
  private starts(): number[] {
    if (this.lineStarts !== null) return this.lineStarts;
    const starts = [0];
    for (let end = this.text.indexOf('\n'); end !== -1; end = this.text.indexOf('\n', end + 1)) starts.push(end + 1);
    this.lineStarts = starts;
    return starts;
  }
}

/**
 * Splits a replacement into the regions it really changes, compared line by line, so that each can be
 * accepted on its own. Changed lines with only blank lines between them belong together: a passage of
 * several paragraphs that was rewritten as a whole stays one region.
 *
 * @param before - The text that is there.
 * @param after - The text that should be there.
 * @returns The regions in order, in the coordinates of `before`; none when both are the same.
 */
export function changedRegions(before: string, after: string): TextEdit[] {
  const regions: TextEdit[] = [];
  for (const edit of findLineEdits(before, after)) {
    const previous = regions.at(-1);
    const between = previous === undefined ? null : before.slice(previous.to, edit.from);
    if (previous !== undefined && between !== null && between.trim() === '') {
      regions[regions.length - 1] = { from: previous.from, to: edit.to, insert: previous.insert + between + edit.insert };
    } else {
      regions.push(edit);
    }
  }
  return regions;
}
