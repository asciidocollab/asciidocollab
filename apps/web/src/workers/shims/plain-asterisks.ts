/** Letters, digits and everything else that is neither blank nor punctuation. */
const WORD_RE = /[^\s\p{P}\p{S}]/u;

/** One or more asterisks in a row, or a backslash with what it escapes. */
const RUN_RE = /\\[\S\s]|\*+/g;

/** A row of asterisks that may still open emphasis. */
interface Opener {
  readonly start: number;
  /** How many asterisks the row has. */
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

/** Whether two rows can pair up: one that both opens and ends does not with every length (rule of three). */
function pairs(opener: Opener, length: number, opens: boolean): boolean {
  if (!opener.closes && !opens) return true;
  return (opener.length + length) % 3 !== 0 || (opener.length % 3 === 0 && length % 3 === 0);
}

/** The positions of the asterisks in a Markdown text that are emphasis, by the rules of CommonMark. */
function emphasisIn(text: string): ReadonlySet<number> {
  const emphasis = new Set<number>();
  let openers: Opener[] = [];
  for (const { 0: row, index } of text.matchAll(RUN_RE)) {
    if (row.startsWith('\\')) continue;
    const { length } = row;
    const before = text.slice(0, index).slice(-1);
    const after = text.charAt(index + length);
    const opens = leans(before, after);
    const closes = leans(after, before);
    let start = index;
    while (closes && start < index + length) {
      const at = openers.findLastIndex((opener) => pairs(opener, length, opens));
      if (at === -1) break;
      const opener = openers[at];
      const count = Math.min(2, index + length - start, opener.open);
      for (let star = 0; star < count; star += 1) {
        emphasis.add(opener.start + opener.open - 1 - star);
        emphasis.add(start + star);
      }
      opener.open -= count;
      start += count;
      // What opened inside the emphasis cannot end outside it.
      openers = openers.slice(0, opener.open > 0 ? at + 1 : at);
    }
    const open = index + length - start;
    if (opens && open > 0) openers.push({ start, length, closes, open });
  }
  return emphasis;
}

/**
 * Escapes the asterisks of a Markdown text that are no emphasis, such as those of `f(*args, **kwargs)`.
 * Mermaid's own reader pairs up more of them than CommonMark does, and takes them out of the text.
 *
 * @param text - The Markdown text.
 * @returns The text with a backslash before every asterisk that has to be drawn.
 */
export function escapePlainAsterisks(text: string): string {
  const emphasis = emphasisIn(text);
  return text.replaceAll(RUN_RE, (row, index: number) =>
    row.startsWith('\\') ? row : [...row].map((star, at) => (emphasis.has(index + at) ? star : `\\${star}`)).join(''),
  );
}
