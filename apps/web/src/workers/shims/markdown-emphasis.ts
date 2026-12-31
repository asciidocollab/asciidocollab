/**
 * Works out the emphasis of a Markdown label by the rules of CommonMark, and writes it as tags. Mermaid's
 * own reader pairs up marks that are plain text, such as those of `f(*args, **kwargs)`, and takes them out.
 */

/** Letters, digits and everything else that is neither blank nor punctuation. */
const WORD_RE = /[^\s\p{P}\p{S}]/u;

/** What separates the lines of a label. */
const LINE_END_RE = /<br\s*\/?>|\r\n?/gi;

/** The end of a paragraph or list item, which emphasis does not go beyond: a blank line or a list item follows. */
const BLOCK_END_RE = /(\n(?=[\t ]*(?:\n|[*-] +\S)))/;

/** The start of a list item, whose mark is no emphasis. */
const BULLET_RE = /^[\t ]*[*-] +(?=\S)/;

/**
 * The parts of a paragraph: an escaped character, inline code and a tag that mermaid reads stay as they are,
 * a link is read on its own, and the rest are the rows of marks.
 */
const PART_RE =
  /\\[!-/:-@[-`{-~]|`[^`\n]+`|<\/?(?:strong|strike|sub|sup|ins|del|em|b|i|u|s|a)(?:\s(?:"[^"]*"|'[^']*'|[^"'<>])*)?>|\[((?:\\.|[^[\]\\]|\[[^[\]]*\])+)\](\((?:\\.|[^\s()\\]|\([^\s()]*\))+(?:\s+(?:"[^"]*"|'[^']*'))?\s*\))|(\*+|_+)/gi;

/** A row of marks that may still open emphasis. */
interface Opener {
  readonly mark: string;
  readonly start: number;
  /** How many marks the row has. */
  readonly length: number;
  /** Whether the row could end emphasis too, as the one in `x**2`. */
  readonly closes: boolean;
  /** How many of them are not used yet; the ones at the end of the row are used first. */
  open: number;
}

/** Whether emphasis can begin where `after` follows `before`; read backwards, whether it can end there. */
function leans(before: string, after: string): boolean {
  if (after === '' || /\s/.test(after)) return false;
  return WORD_RE.test(after) || before === '' || !WORD_RE.test(before);
}

/** Whether a row can begin and end emphasis. An underscore cannot within a word, as in `snake_case`. */
function roles(mark: string, before: string, after: string): { readonly opens: boolean; readonly closes: boolean } {
  const opens = leans(before, after);
  const closes = leans(after, before);
  if (mark === '*' || opens !== closes) return { opens, closes };
  return { opens: opens && !WORD_RE.test(before), closes: closes && !WORD_RE.test(after) };
}

/** Whether two rows can pair up: one that both opens and ends does not with every length (rule of three). */
function pairs(opener: Opener, mark: string, length: number, opens: boolean): boolean {
  if (opener.mark !== mark) return false;
  if (!opener.closes && !opens) return true;
  return (opener.length + length) % 3 !== 0 || (opener.length % 3 === 0 && length % 3 === 0);
}

/** Writes the emphasis of one paragraph, or of the text of a link, as tags. */
function writeBlock(block: string): string {
  /** What is written in place of a part of the paragraph, by its position. */
  const written = new Map<number, { readonly length: number; readonly by: string }>();
  let openers: Opener[] = [];
  for (const { 0: part, 1: label, 2: target, index } of block.matchAll(PART_RE)) {
    if (label !== undefined) written.set(index, { length: part.length, by: `[${writeBlock(label)}]${target}` });
    if (!/^[*_]/.test(part)) continue;
    const mark = part.charAt(0);
    const { length } = part;
    const before = /.$/u.exec(block.slice(Math.max(0, index - 2), index))?.[0] ?? '';
    const after = /^./u.exec(block.slice(index + length, index + length + 2))?.[0] ?? '';
    const { opens, closes } = roles(mark, before, after);
    let start = index;
    for (let at = index; at < index + length; at += 1) written.set(at, { length: 1, by: `\\${mark}` });
    while (closes && start < index + length) {
      const at = openers.findLastIndex((opener) => pairs(opener, mark, length, opens));
      if (at === -1) break;
      const opener = openers[at];
      const count = Math.min(2, index + length - start, opener.open);
      const tag = count === 2 ? 'b' : 'i';
      opener.open -= count;
      for (let used = 0; used < count; used += 1) {
        written.set(opener.start + opener.open + used, { length: 1, by: used === 0 ? `<${tag}>` : '' });
        written.set(start + used, { length: 1, by: used === 0 ? `</${tag}>` : '' });
      }
      start += count;
      // What opened inside the emphasis cannot end outside it.
      openers = openers.slice(0, opener.open > 0 ? at + 1 : at);
    }
    const open = index + length - start;
    if (opens && open > 0) openers.push({ mark, start, length, closes, open });
  }
  let text = '';
  let at = 0;
  for (const [position, { length, by }] of [...written].toSorted(([one], [other]) => one - other)) {
    text += block.slice(at, position) + by;
    at = position + length;
  }
  return text + block.slice(at);
}

/**
 * Writes the emphasis of a Markdown label as `<b>` and `<i>`, and puts a backslash before every asterisk and
 * underscore that is none, so that nothing is left for mermaid to pair up.
 *
 * @param label - The Markdown text, of one or more lines.
 * @returns The same label, which every Markdown reader now reads alike.
 */
export function writeEmphasis(label: string): string {
  const text = label.replaceAll(LINE_END_RE, '\n');
  // A dash or an asterisk before a single line is a minus or a bullet that the author drew.
  if (!text.trim().includes('\n')) return writeBlock(text.replace(/^(\s*)([*-])(?= )/, String.raw`$1\$2`));
  return text
    .split(BLOCK_END_RE)
    .map((block) => {
      const bullet = BULLET_RE.exec(block)?.[0] ?? '';
      return bullet + writeBlock(block.slice(bullet.length));
    })
    .join('');
}
