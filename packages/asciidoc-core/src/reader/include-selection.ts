/** Which lines of a file an include asks for, and how much a document may include. */

/** A line of an included file and its 1-based number there. */
export interface NumberedLine {
  /** Without its line break. */
  readonly text: string;
  /** Counted from 1. */
  readonly number: number;
}

/** The names of files Asciidoctor's preprocessor reads directives in, in the case it expects. */
const DIRECTIVE_FILE_RE = /\.(?:adoc|asciidoc|asc|ad|txt)$/;

/**
 * Whether Asciidoctor reads the include and conditional directives of an included file. In any other
 * file, such as source code, a line that looks like one is text.
 *
 * @param path - The file's path or the include target that names it.
 * @returns True for an AsciiDoc or `.txt` file.
 */
export function holdsDirectives(path: string): boolean {
  return DIRECTIVE_FILE_RE.test(path);
}

/**
 * Tells whether a file is a document itself, and not a sample of code or text.
 *
 * @param path - The file's path or the include target that names it.
 * @returns False for a `.txt` file, although its directives count.
 */
export function isAsciiDocument(path: string): boolean {
  return holdsDirectives(path) && !path.endsWith('.txt');
}

/** How deep includes may nest. */
export const MAX_INCLUDE_DEPTH = 64;

/**
 * A GLOBAL ceiling on the total number of include expansions across the whole assembly. The per-chain
 * cycle guard only stops a file from including itself transitively; it does NOT stop the same file
 * being re-included along many distinct paths (a diamond / doubling fan-out), which is exponential in
 * depth and can OOM/pin the worker on attacker-authored content. This budget bounds total work — and
 * therefore total assembled output — regardless of include-graph shape (client-DoS guard). It is
 * generous enough for legitimate multi-file books (thousands of includes) while capping pathological
 * fan-out; once spent, every further include is gated off with the `limit` reason.
 */
export const MAX_INCLUDE_EXPANSIONS = 10_000;

/**
 * A ceiling on the characters all the includes of one assembly take between them. The expansion limit
 * bounds how many includes are expanded, not how large they are: a few thousand expansions of a large
 * file would build a string of gigabytes, on the main thread for the PDF diagram pre-pass. Ample for any
 * real book (16 Mi characters); once spent, every further include is gated off with the `limit` reason.
 */
export const MAX_INCLUDED_CHARACTERS = 16 * 1024 * 1024;

// A tag marker, `tag::NAME[]` or `end::NAME[]`, which Asciidoctor finds anywhere on a line, whatever comment
// it is written in, before a space or the end of the line, which a line
// separator is as well, but not before a tab. Captures the kind (`tag`/`end`) and the region
// NAME. The marker lines themselves are EXCLUDED from a tag-filtered slice.
export const TAG_MARKER_RE = /\b(tag|end)::((?:(?!tag::|end::)[^\s[\]])+)\[\](?=[ \r\u{2028}\u{2029}]|$)/u;

/** A line that starts or ends a region with a name. */
interface TagMarker {
  /** The index of the line. */
  readonly at: number;
  readonly isStart: boolean;
  readonly name: string;
}

/** The markers of texts that were asked for already: a book can take very many regions from one large file. */
const MARKERS = new WeakMap<readonly NumberedLine[], readonly TagMarker[]>();

/** Finds the markers in some lines, which are looked at only once. */
function markersIn(lines: readonly NumberedLine[]): readonly TagMarker[] {
  const known = MARKERS.get(lines);
  if (known !== undefined) return known;
  const markers = lines.flatMap(({ text }, at): TagMarker[] => {
    const marker = text.includes('::') ? TAG_MARKER_RE.exec(text) : null;
    return marker === null ? [] : [{ at, isStart: marker[1] === 'tag', name: marker[2] }];
  });
  MARKERS.set(lines, markers);
  return markers;
}

/**
 * Select the lines of `source` chosen by `selectors`, excluding the `tag::`/`end::` marker lines
 * themselves. This reproduces Asciidoctor's tag-filtering algorithm, including the wildcard
 * semantics that distinguish `*` from `**`:
 *  - a bare `name` selects that region; `!name` deselects it.
 *  - `*` selects any TAGGED region but NOT lines outside a region; `**` selects ALL lines (tagged AND
 *    untagged). `**` is applied first regardless of where it appears, then `*` refines tagged lines.
 *  - `!*` selects only untagged content (it implies `**;!*`); `!**` deselects everything. Behind another
 *    selector `!*` says nothing about untagged lines, which then stay out.
 *  - when only exclusions are given, every other line is selected by default.
 * A non-matching selector simply yields no lines (graceful empty slice).
 *
 * @param lines - The lines of the included file.
 * @param selectors - The names, in the order they are given.
 * @returns The lines that are asked for.
 */
export function selectTaggedLines<Line extends NumberedLine>(lines: readonly Line[], selectors: readonly string[]): Line[] {
  // Parse selectors into name→include directives (last write wins); `!name` ⇒ false.
  const directives = new Map<string, boolean>();
  for (const token of selectors) {
    if (token === '' || token === '!') continue;
    if (token.startsWith('!')) directives.set(token.slice(1), false);
    else directives.set(token, true);
  }

  // Resolve the base selection (for lines outside any kept region) and the `wildcard` applied to a
  // tag that is not explicitly named — mirroring Asciidoctor's `**`-then-`*` precedence.
  let select: boolean;
  let baseSelect: boolean;
  let wildcard: boolean | undefined;
  if (directives.has('**')) {
    select = baseSelect = directives.get('**')!;
    directives.delete('**');
    if (directives.has('*')) {
      wildcard = directives.get('*');
      directives.delete('*');
    } else if (!select && directives.values().next().value === false) {
      wildcard = true;
    }
  } else if (directives.has('*')) {
    const isFirst = directives.keys().next().value === '*';
    wildcard = directives.get('*');
    directives.delete('*');
    select = baseSelect = isFirst && !wildcard;
  } else {
    // No wildcard: select everything by default only when every directive is an exclusion.
    select = baseSelect = ![...directives.values()].includes(true);
  }

  // Stack of [tagName, selectWhileOpen]; restoring on `end::` reproduces include-scoped nesting.
  const stack: Array<[string, boolean]> = [];
  let activeTag: string | null = null;
  const kept: Line[] = [];
  let from = 0;
  // Marker lines are never emitted.
  const takeUpTo = (end: number): void => {
    if (select) for (let at = from; at < end; at++) kept.push(lines[at]);
    from = end + 1;
  };
  for (const { at, isStart, name } of markersIn(lines)) {
    takeUpTo(at);
    if (isStart) {
      if (directives.has(name)) {
        select = directives.get(name)!;
        stack.push([(activeTag = name), select]);
      } else if (wildcard !== undefined) {
        // A nested unlisted tag inside an already-deselected region stays deselected.
        select = activeTag !== null && !select ? false : wildcard;
        stack.push([(activeTag = name), select]);
      }
      // else: unlisted tag with no wildcard — not tracked; `select` is unchanged.
    } else if (name === activeTag) {
      stack.pop();
      [activeTag, select] = stack.at(-1) ?? [null, baseSelect];
    } else if (directives.has(name)) {
      // The region ends inside another one, which goes on and must not lead back to it.
      const open = stack.findLastIndex(([tag]) => tag === name);
      if (open !== -1) stack.splice(open, 1);
    }
  }
  takeUpTo(lines.length);
  return kept;
}

/**
 * The names or ranges in a value, which stand between commas, or where there are none between semicolons. Those behind
 * the last one with a text count for nothing, as Ruby splits a text.
 *
 * @param value - The value of a `lines` or `tags` attribute.
 * @returns The parts, those with no text between others too.
 */
export function partsOf(value: string): string[] {
  const parts = value.split(value.includes(',') ? ',' : ';');
  return parts.slice(0, parts.findLastIndex((part) => part !== '') + 1);
}

/**
 * The lines whose numbers a `lines` attribute names. What is no number counts as 0. Asciidoctor goes through the file once
 * and waits for the lowest number that is left. A number no line has, such as 0, keeps out what stands behind it.
 *
 * @param lines - The lines of the included file.
 * @param written - The value of the attribute.
 * @returns The lines that are asked for, or null when every range ends before it starts, which asks for nothing and so for
 *   the whole file.
 */
export function selectNumberedLines<Line>(lines: readonly Line[], written: string): Line[] | null {
  const starts = new Map<number, number>();
  const add = (first: number, last: number): void => {
    // The number behind that of the last line stands for all that no line has.
    const from = Math.min(Math.max(0, first), lines.length + 1);
    starts.set(from, Math.max(starts.get(from) ?? 0, Math.min(last, lines.length + 1)));
  };
  let isOpen = false;
  for (const part of partsOf(written)) {
    const at = part.indexOf('..');
    const first = Number.parseInt(part, 10) || 0;
    const last = at === -1 ? first : Number.parseInt(part.slice(at + 2), 10);
    const goesOn = at !== -1 && (part.length === at + 2 || last < 0);
    if (goesOn) add(first, first);
    else if (first <= last) add(first, last);
    isOpen ||= goesOn;
  }
  if (starts.size === 0) return null;
  if (starts.has(0)) return [];
  // A book can take a few lines of a very long file many times, so that nothing goes through all of them.
  let taken = 0;
  const kept: Line[][] = [];
  const inOrder = [...starts].toSorted(([one], [other]) => one - other);
  for (const [first, last] of inOrder) {
    const from = Math.max(taken, first - 1);
    const to = Math.max(taken, last);
    kept.push(lines.slice(from, to));
    taken = to;
  }
  if (isOpen) kept.push(lines.slice(taken));
  return kept.flat();
}
