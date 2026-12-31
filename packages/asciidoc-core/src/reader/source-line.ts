/**
 * One line of a file, or the rest of one, as the reader hands it from function to function. It never loses its place, so
 * whatever is found in it can be named by file and offset, however many blocks and includes it was read through.
 */
export interface SourceLine {
  /** Without the blanks at its end. */
  readonly text: string;
  /** The file it stands in, or null for a line the reader puts in itself around an include with a level offset. */
  readonly file: string | null;
  /** Its 1-based number in the file. */
  readonly number: number;
  /** The offset in the file, in UTF-16 units, of the first character of `text` that stands there. */
  readonly from: number;
  /** For a line the reader puts in itself at the top of an included file: the file of the directive, whose lines it belongs to. */
  readonly within?: string;
  /** How often the file was included before, where it was. */
  readonly repeat?: number;
  /** How many blanks the reader put in front of that character, as the `indent` of an include asks. */
  readonly added?: number;
  /**
   * Set on the `+` that joins a block to a list item, which counts as neither text nor a blank line. Its text becomes
   * empty once the block it joins is known.
   */
  readonly isJoint?: true;
  /**
   * Where in `text` a character of the file was left out, such as the backslash before a separator in a table cell, in
   * ascending order.
   */
  readonly gaps?: readonly number[];
  /**
   * The number of characters of the file the text was made of, where they are not those of the text. Every part of such a
   * line stands for all of them.
   */
  readonly span?: number;
  /** For such a line, the end of it that stands in the file as it is: the index it starts at, and its offset in the file. */
  readonly kept?: { readonly index: number; readonly from: number };
}

/** What a file can start with to say how it is encoded. */
export const BYTE_ORDER_MARK = '\u{FEFF}';

/**
 * Drops the characters Asciidoctor trims from the end of a line, which are fewer than those of `trimEnd`.
 *
 * @param text - A line without the break at its end.
 * @returns What is left of it.
 */
export function withoutTrailingBlanks(text: string): string {
  // Most lines end in a character above the blank.
  if ((text.at(-1) ?? '') > ' ') return text;
  let end = text.length;
  while (end > 0) {
    const code = Number(text.codePointAt(end - 1));
    if (code !== 32 && (code < 9 || code > 13)) break;
    end--;
  }
  return end === text.length ? text : text.slice(0, end);
}

/**
 * Where a mark stands next.
 *
 * @param text - Where to look.
 * @param mark - What to look for.
 * @param from - The index to start at.
 * @returns Its index, or that of the end of the text where there is no more of it.
 */
export function indexOrEnd(text: string, mark: string, from: number): number {
  const at = text.indexOf(mark, from);
  return at === -1 ? text.length : at;
}

/**
 * Splits a file into lines at `\n`, `\r\n` and `\r`, without the blanks at their ends and without a byte order mark.
 *
 * @param content - The file's full text.
 * @param file - The name its lines carry.
 * @param trims - False for a file whose text is no AsciiDoc, where the blanks at the end of a line stay.
 * @returns The lines; a line break at the end of the file adds an empty last one.
 */
export function linesOf(content: string, file: string, trims = true): SourceLine[] {
  const lines: SourceLine[] = [];
  let from = content.startsWith(BYTE_ORDER_MARK) ? 1 : 0;
  // Each mark is looked for again only behind the last one found: a file may have one kind at its end alone.
  let newline = -1;
  let carriageReturn = -1;
  for (let number = 1; ; number++) {
    if (newline < from) newline = indexOrEnd(content, '\n', from);
    if (carriageReturn < from) carriageReturn = indexOrEnd(content, '\r', from);
    const end = Math.min(newline, carriageReturn);
    const next = end === carriageReturn && newline === end + 1 ? end + 2 : end + 1;
    const text = content.slice(from, end);
    lines.push({ text: trims ? withoutTrailingBlanks(text) : text, file, number, from });
    if (end >= content.length) return lines;
    from = next;
  }
}

/** Knows the lines of files, so that each text is split only once however many includes bring it. */
export class FileLines {
  private readonly known = new Map<string, { readonly content: string; readonly lines: readonly SourceLine[] | null }>();

  /** Does what {@link linesOf} does, once for all who keep some of the lines. */
  of(content: string, file: string, trims = true): readonly SourceLine[] {
    return this.once(`${trims}\t${file}`, content, () => linesOf(content, file, trims).map((line) => ({ ...line, text: ownText(line.text) }))) ?? [];
  }

  /**
   * Finds some lines, unless they were found in the same text before.
   *
   * @param key - Names the file and what is looked for in it.
   * @param content - The text of the file.
   * @param find - Finds them, or null.
   * @returns What it has found.
   */
  once(key: string, content: string, find: () => readonly SourceLine[] | null): readonly SourceLine[] | null {
    let known = this.known.get(key);
    if (known?.content !== content) this.known.set(key, (known = { content, lines: find() }));
    return known.lines;
  }

  /** Lets go of all lines. */
  clear(): void {
    this.known.clear();
  }
}

/**
 * A copy of a text that was cut out of another one. What is cut out keeps all of the other in memory, so that one line
 * that is kept would keep the whole file.
 *
 * @param text - A line of a file.
 * @returns The same characters.
 */
export const ownText = (text: string): string => ` ${text}`.slice(1);

const areSameGaps = (one: readonly number[] = [], other: readonly number[] = []): boolean =>
  one.length === other.length && one.every((gap, index) => gap === other[index]);

/**
 * Whether two lines are the same in all that is read from them.
 *
 * @param one - A line, or null for none.
 * @param other - Another one.
 * @returns False as well where only their places differ.
 */
export function isSameLine(one: SourceLine | null, other: SourceLine | null): boolean {
  if (one === other) return true;
  if (
    one === null ||
    other === null ||
    one.text !== other.text ||
    one.file !== other.file ||
    one.repeat !== other.repeat ||
    one.within !== other.within ||
    one.isJoint !== other.isJoint
  ) {
    return false;
  }
  // One the reader put in itself stands nowhere.
  if (one.file === null) return true;
  return one.number === other.number && one.from === other.from && one.span === other.span && one.added === other.added && areSameGaps(one.gaps, other.gaps);
}

/**
 * The index of the character behind another one, which can take two places. A search that goes on in the middle of one
 * is led back to its start by a pattern with the flag `u`, and never ends.
 *
 * @param text - Where the character stands.
 * @param at - The index it starts at.
 * @returns An index that is always higher.
 */
export function behindCharacter(text: string, at: number): number {
  return at + (Number(text.codePointAt(at)) > 0xFF_FF ? 2 : 1);
}

/** How many of the gaps in a line stand before one of its characters, or right at it. */
function gapsUpTo(gaps: readonly number[], index: number): number {
  let low = 0;
  let high = gaps.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (gaps[middle] <= index) low = middle + 1;
    else high = middle;
  }
  return low;
}

/**
 * Where a character of a line stands in its file.
 *
 * @param line - A line, or what is left of one.
 * @param index - The index of the character in the text of the line.
 * @returns The offset, in UTF-16 units. For a blank the reader put in front it is that of the first real character.
 */
export function offsetIn(line: SourceLine, index: number): number {
  const { from, added = 0, gaps } = line;
  if (added === 0 && gaps === undefined) return from + index;
  const at = Math.max(index, added);
  return from + at - added + (gaps === undefined ? 0 : gapsUpTo(gaps, at));
}

/**
 * The part of a line between two of its characters.
 *
 * @param line - A line, or what is left of one.
 * @param start - How many characters to leave out.
 * @param end - The character before which the part ends; the end of the line by default.
 * @returns The part, which knows its own offset.
 */
export function partOf(line: SourceLine, start: number, end = line.text.length): SourceLine {
  const { file, number, repeat, span } = line;
  const text = line.text.slice(start, end);
  const own = { text, file, number, ...(repeat !== undefined && { repeat }) };
  if (span !== undefined) {
    return {
      ...own,
      from: line.from,
      span,
      ...(line.kept && {
        kept: {
          index: Math.max(0, line.kept.index - start),
          from: line.kept.from + Math.max(0, start - line.kept.index),
        },
      }),
    };
  }
  const part = { ...own, from: offsetIn(line, start) };
  const added = Math.min(part.text.length, Math.max(0, (line.added ?? 0) - start));
  const gaps = line.gaps?.slice(gapsUpTo(line.gaps, start), gapsUpTo(line.gaps, end - 1)).map((gap) => gap - start) ?? [];
  return { ...part, ...(added > 0 && { added }), ...(gaps.length > 0 && { gaps }) };
}

/**
 * What the reader makes of a line where it is no part of it.
 *
 * @param line - Where it is read.
 * @param text - What is read in its place.
 * @param end - The index in the line from which on that has the same characters up to its end; none by default.
 * @returns A line of which every part stands for the whole one.
 */
export function withText(line: SourceLine, text: string, end = line.text.length): SourceLine {
  const { file, number, from, repeat } = line;
  const { length } = line.text;
  return {
    text,
    file,
    number,
    from,
    span: length,
    ...(repeat !== undefined && { repeat }),
    ...(end < length && { kept: { index: text.length - (length - end), from: offsetIn(line, end) } }),
  };
}

/** The end of some parts of a line that stands in the file as it is, and in one piece. */
function keptIn(parts: readonly SourceLine[]): SourceLine['kept'] {
  let found: SourceLine['kept'];
  let length = 0;
  for (const { text, kept } of parts) {
    const goesOn = found !== undefined && kept?.index === 0 && kept.from === found.from + length - found.index;
    if (text !== '' && !goesOn) found = kept && { index: length + kept.index, from: kept.from };
    length += text.length;
  }
  return found;
}

/**
 * Puts parts of the same line together, each of which may start later than the one before it ends.
 *
 * @param parts - The parts from left to right, at least one.
 * @returns A line in which every character still knows its place.
 */
export function joinParts(parts: readonly SourceLine[]): SourceLine {
  const [first, ...others] = parts.filter((part) => part.text !== '');
  if (first === undefined) return parts[0];
  if (first.span !== undefined) return { ...first, text: parts.map((part) => part.text).join(''), kept: keptIn(parts) };
  const gaps = [...(first.gaps ?? [])];
  let { text } = first;
  // Where the file goes on behind the parts so far. Blanks the reader put in stand for none of its characters.
  let end = offsetIn(first, text.length);
  for (const part of others) {
    const seam = text.length;
    for (; end < part.from; end++) gaps.push(seam);
    for (const gap of part.gaps ?? []) gaps.push(gap + seam);
    text += part.text;
    end = offsetIn(part, part.text.length);
  }
  return { ...first, text, ...(gaps.length > 0 && { gaps }) };
}

/**
 * Whether a line ends a paragraph and separates blocks.
 *
 * @param line - The next one of a paragraph or an item.
 * @returns False for a joint, although its text may be empty.
 */
export function isBlank(line: SourceLine): boolean {
  return line.text === '' && line.isJoint !== true;
}
