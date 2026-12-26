/**
 * The part of a file an include directive takes, by the `lines=` and the `tags=`/`tag=` in its attribute list. The
 * single copy shared by the server (`@asciidocollab/domain`) and the editor (`apps/web`).
 */
import { selectNumberedLines, selectTaggedLines, type NumberedLine } from '../reader/include-selection';
import { INCLUDE_TAGS_RE, INCLUDE_LINES_RE, SELECTOR_SEPARATOR_RE } from './grammar';

/**
 * Parse the tag filter from an include directive's attribute list (`tags=`/`tag=`). Tokens are
 * separated by `;` or `,`, may be quoted, and support negation (`!tag`) and the `*`/`**` wildcards.
 * Returns the ordered token list, or `null` when no tag selector is present (no filter).
 */
export function parseIncludeTags(attributes: string): string[] | null {
  const match = INCLUDE_TAGS_RE.exec(attributes);
  if (match === null) return null;
  const raw = match[1] ?? match[2] ?? match[3] ?? '';
  return raw
    .split(SELECTOR_SEPARATOR_RE)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

/**
 * The part of an included file its include directive takes: the lines of `lines=`, or without it those of the
 * `tags=` regions.
 *
 * @param source - The included file's full text.
 * @param attributes - The include directive's attribute list.
 * @returns The selected lines, or the whole text when the directive has no filter.
 */
export function selectIncludedLines(source: string, attributes: string): string {
  return selectIncludedPart(source, attributes).text;
}

/** The lines an include takes of a file, with where each of them stands in that file. */
export interface IncludedPart {
  /** The selected lines, joined. */
  readonly text: string;
  /**
   * The 1-based line in the file of each line of {@link IncludedPart.text}; undefined when the part is
   * the whole file, whose line `i` (0-based) is line `i + 1`.
   */
  readonly lineNumbers: readonly number[] | undefined;
}

/**
 * {@link selectIncludedLines}, keeping each selected line's number in the file, so a location in the
 * part can be traced back to the file.
 *
 * @param source - The included file's full text.
 * @param attributes - The include directive's attribute list.
 * @returns The selected text and the file line of each of its lines; the file as it is, with no line
 *   numbers, when the include selects no lines or tags.
 */
export function selectIncludedPart(source: string, attributes: string): IncludedPart {
  const numbers = INCLUDE_LINES_RE.exec(attributes);
  const tags = parseIncludeTags(attributes);
  const whole = { text: source, lineNumbers: undefined };
  const names = numbers === null ? tags : [];
  if (names === null) return whole;
  const all: NumberedLine[] = source.split('\n').map((text, index) => ({ text, number: index + 1 }));
  if (all.at(-1)?.text === '') all.pop();
  const lines = numbers === null ? selectTaggedLines(all, names) : selectNumberedLines(all, numbers[1] ?? numbers[2] ?? numbers[3].trimEnd());
  if (lines === null) return whole;
  return { text: lines.map((line) => line.text).join('\n'), lineNumbers: lines.map((line) => line.number) };
}
