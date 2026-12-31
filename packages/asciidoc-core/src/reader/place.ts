import { firstThat } from './sorted';
import { offsetIn, type SourceLine } from './source-line';
import type { Range } from './stretches';

/** A stretch of one line of a file. */
export interface Place {
  /** The name it was read under. */
  readonly file: string;
  /** The 1-based number of the line. */
  readonly line: number;
  /** Offsets in the file, in UTF-16 units. */
  readonly from: number;
  /** Behind the last character. */
  readonly to: number;
  /** How often the file was included before, where it was. */
  readonly repeat?: number;
}

/** What a line has of a text: the whole of it, or what is left without a marker or label. */
export interface TextLine {
  /** As it is written, or for a title that an attribute reference made, as that made it. */
  readonly text: string;
  /** Where its first and last character stand, or the whole line of such a title. */
  readonly place: Place;
  /** The line it was read from, by which {@link placeIn} finds a part of the text. */
  readonly source: SourceLine;
}

/** Whether two places are the same one. */
export const isSamePlace = (one: Place | null, other: Place): boolean => one?.file === other.file && one.from === other.from && one.repeat === other.repeat;

/** The text that was looked at last, and where the breaks in it are: a line can hold thousands of places. */
let [lastText, lastBreaks]: [string, readonly number[]] = ['', []];

function breaksIn(text: string): readonly number[] {
  // Another line with the same text is remembered too, as it takes a look at all characters to see that it is the same.
  if (lastText !== text) lastBreaks = text.includes('\r') ? [...text.matchAll(/\r/g)].map(({ index }) => index) : [];
  lastText = text;
  return lastBreaks;
}

/**
 * Where a line, or the end of it from a character on, stands.
 *
 * @param line - A line, or what is left of one.
 * @param start - The character to start with.
 * @param end - The character before which to end.
 * @returns The place, or null for a line the reader made up.
 */
export function placeOf(line: SourceLine, start = 0, end = line.text.length): Place | null {
  const { text, file, number, from, span, repeat } = line;
  if (file === null) return null;
  const range = span === undefined ? rangeIn(line, start, end) : { from, to: from + span };
  // An include that asks for some lines of a file counts a lone `\r` as a character of its line.
  const lineOfPart = number + firstThat(breaksIn(text), (at) => at >= start);
  // Written out both times: a document keeps hundreds of thousands of them, and what is added later takes more memory.
  return repeat === undefined ? { file, line: lineOfPart, from: range.from, to: range.to } : { file, line: lineOfPart, from: range.from, to: range.to, repeat };
}

/**
 * Where a part of a line stands in the file, if its characters stand there as they are.
 *
 * @param line - A line, or what is left of one.
 * @param start - The index of its first character.
 * @param end - The index behind its last one.
 * @returns Null for what the reader has made of a line in place of its own characters.
 */
export function ownPlaceOf(line: SourceLine, start: number, end: number): Place | null {
  const place = placeOf(line, start, end);
  if (place === null || line.span === undefined) return place;
  const { kept } = line;
  return kept === undefined || start < kept.index ? null : { ...place, from: kept.from + start - kept.index, to: kept.from + end - kept.index };
}

/** The offsets of a part of a line. Blanks the reader put in stand nowhere. */
function rangeIn(line: SourceLine, start: number, end: number): Pick<Place, 'from' | 'to'> {
  const from = offsetIn(line, start);
  return { from, to: end <= Math.max(start, line.added ?? 0) ? from : offsetIn(line, end - 1) + 1 };
}

/**
 * Where each line stands in the text they make.
 *
 * @param lines - The lines of a text.
 * @returns For each of them its stretch, with the break behind it.
 */
export function rangesOf(lines: ReadonlyArray<Pick<TextLine, 'text'>>): Range[] {
  let start = 0;
  return lines.map(({ text }): Range => [start, (start += text.length + 1)]);
}

/**
 * Where a part of a text stands. The text does not always hold every character of the file: a table takes the backslash
 * before a separator away, and an include can give its lines another indent.
 *
 * @param line - A line of the text.
 * @param start - The index of the first character of the part.
 * @param end - The index behind its last one.
 * @returns The place, which is the whole line where an attribute reference made the text.
 */
export function placeIn({ place, source }: TextLine, start: number, end: number): Place {
  return source.span === undefined ? { ...place, ...rangeIn(source, start, end) } : place;
}
