/**
 * @file Where in a theme file text goes in or comes out.
 *
 * Everything here works on places in the text and never writes the file again as a whole, which is what
 * keeps comments, blank lines, quotes and the order of the settings as the member left them.
 */

import type { ThemeBlock, ThemeDefinition, ThemeSource } from '@asciidocollab/shared/theme';
import { Lexer } from 'yaml';

/** A change to a text. Several belong together, do not overlap, and all count from the text as it was. */
export interface TextEdit {
  /** Where the replaced text begins. */
  readonly from: number;
  /** Where it ends. */
  readonly to: number;
  /** The text that takes its place. */
  readonly insert: string;
}

interface Span {
  readonly from: number;
  readonly to: number;
}

/** A name in the file: of one setting, or of a heading with settings in it. */
type Place = ThemeDefinition | ThemeBlock;

/** How far a name is moved in from its heading in a file that shows no other habit. */
const USUAL_STEP = 2;

const VALUE_MARK = '\u001F';
const LEXER_MARKS: ReadonlySet<string> = new Set(['\u0002', '\u0018', VALUE_MARK]);

/** The mark in front of a text of several lines that keeps the blank lines behind it as well. */
const KEEPS_BLANK_LINES = /^[|>]\d?\+/;

const isBlock = (place: Place): place is ThemeBlock => 'flow' in place;

/**
 * Apply changes to a text.
 *
 * @param text - The text the changes were planned for.
 * @param edits - The changes.
 * @returns The new text.
 */
export function applyTextEdits(text: string, edits: readonly TextEdit[]): string {
  let result = text;
  for (const { from, to, insert } of edits.toSorted((a, b) => b.from - a.from)) result = result.slice(0, from) + insert + result.slice(to);
  return result;
}

/**
 * Find the comments of a theme file.
 *
 * @param text - The whole file.
 * @param definitions - The settings in it. The renderer takes a colour such as `#333333` for a value, which
 *   is a comment by the rules of YAML.
 * @returns Where each one is, from its `#` to the end of its line.
 */
export function commentsOf(text: string, definitions: readonly ThemeDefinition[]): readonly Span[] {
  const colourEnds = new Map(definitions.flatMap(({ valueFrom, valueTo }) => (text[valueFrom] === '#' ? [[valueFrom, valueTo]] : [])));
  const comments: Span[] = [];
  let from = 0;
  let mark = '';
  for (const token of new Lexer().lex(text)) {
    // The lexer puts marks of its own between the pieces of the text. One of them says that a value
    // follows, which may begin with a `#` as well.
    if (LEXER_MARKS.has(token)) {
      mark = token;
      continue;
    }
    const to = from + token.length;
    if (token.startsWith('#') && mark !== VALUE_MARK) {
      const colourEnd = colourEnds.get(from);
      const start = colourEnd === undefined ? from : text.indexOf('#', colourEnd);
      if (start !== -1 && start < to) comments.push({ from: start, to });
    }
    from = to;
    mark = '';
  }
  return comments;
}

/** Where an added setting stands among those it has to do with, as the renderer calculates from the top down. */
export interface AddedOrder {
  /** What is calculated from it, from the top down. */
  readonly above: readonly ThemeDefinition[];
  /** The last of those that it is calculated from. */
  readonly below?: ThemeDefinition;
}

/** A theme file with the places in it. */
export class ThemeText {
  private readonly eol: string;
  /** Where the file begins, which is behind a byte order mark. */
  private readonly start: number;
  private readonly comments: readonly Span[];
  private readonly places: readonly Place[];

  /**
   * Prepare a file for changes.
   *
   * @param text - The whole file.
   * @param source - What {@link readThemeSource} found in it.
   */
  constructor(
    private readonly text: string,
    private readonly source: ThemeSource,
  ) {
    this.start = text.startsWith('\uFEFF') ? 1 : 0;
    this.eol = text.includes('\r\n') ? '\r\n' : '\n';
    this.comments = commentsOf(text, source.definitions);
    this.places = [...source.definitions, ...source.blocks];
  }

  /**
   * Replace a whole value.
   *
   * @param definition - The setting.
   * @param written - The new value as text.
   * @returns The changes.
   */
  replaceValue(definition: ThemeDefinition, written: string): TextEdit[] {
    const { keyFrom, keyTo, valueFrom } = definition;
    const colon = /^\s*:/.exec(this.text.slice(keyTo));
    const afterColon = keyTo + (colon?.[0].length ?? 0);
    const to = this.endOf(definition);
    if (definition.text === '') return [{ from: afterColon, to: afterColon, insert: `${colon ? '' : ':'} ${written}` }];
    const comments = this.commentsIn(afterColon, to);
    if (comments.length === 0 && !/[\n\r!]/.test(this.text.slice(afterColon, valueFrom))) return [{ from: valueFrom, to, insert: written }];
    // A value that was spread over lines comes to stand on one, and the comments in it go above. A mark in
    // front of the old value goes with it.
    const line = this.lineStart(keyFrom);
    const above = comments.map((comment) => `${this.indentAt(keyFrom)}${comment}${this.eol}`).join('');
    return [...(above === '' ? [] : [{ from: line, to: line, insert: above }]), { from: afterColon, to, insert: ` ${written}` }];
  }

  /**
   * Whether a setting is below everything that can go under a heading.
   *
   * @param definition - What has to come first.
   * @param heading - The innermost one that the file has.
   * @returns Whether it begins after the end of what is there now.
   */
  isBelow({ keyFrom }: ThemeDefinition, heading: Place): boolean {
    return keyFrom >= this.endOf(heading);
  }

  /**
   * Replace the values of a list, and only those that change.
   *
   * @param definition - The setting.
   * @param written - The text of every value of the new list.
   * @returns The changes.
   */
  replaceParts(definition: ThemeDefinition, written: readonly string[]): TextEdit[] {
    const whole = (): TextEdit[] => this.replaceValue(definition, `[${written.join(', ')}]`);
    const parts = definition.parts ?? [];
    const last = parts.at(-1);
    if (last === undefined || written.length < parts.length || parts.some(({ text }) => text === '')) return whole();
    const changed = parts.flatMap(({ from, text }, index): TextEdit[] => {
      const kept = text.trimEnd();
      return kept === written[index] ? [] : [{ from, to: from + kept.length, insert: written[index] }];
    });
    const added = written.slice(parts.length);
    if (added.length === 0) return changed;
    if (definition.text.startsWith('[')) return [...changed, { from: last.to, to: last.to, insert: added.map((text) => `, ${text}`).join('') }];
    const end = this.lineEnd(this.endOf(definition));
    const dash = ' '.repeat(this.columnOf(definition.valueFrom));
    return [...changed, { from: end, to: end, insert: added.map((text) => `${this.eol}${dash}- ${text}`).join('') }];
  }

  /**
   * Add a setting.
   *
   * @param heading - Where it goes, or `undefined` for a place of its own at the end.
   * @param names - The names still needed, from the outermost one inwards.
   * @param written - The value as text.
   * @param order - What it should be above, where the heading allows it, and what it must stay below.
   * @returns The change.
   */
  add(heading: Place | undefined, names: readonly string[], written: string, { above, below }: AddedOrder): TextEdit {
    if (heading !== undefined && isBlock(heading) && heading.flow) return this.addBetweenBraces(heading, names, written);
    const root = this.lastRootPlace();
    const column = heading === undefined ? (root === undefined ? 0 : this.columnOf(root.keyFrom)) : this.columnInside(heading);
    const lines = names.map((name, index) => `${' '.repeat(column + index * this.step())}${name}:${index === names.length - 1 ? ` ${written}` : ''}`);
    const after = heading ?? root;
    if (after === undefined) return this.addAtEnd(lines.join(this.eol));
    const next = above.flatMap((user) => this.placeAround(user, heading) ?? []).find(({ keyFrom }) => below === undefined || keyFrom > below.keyFrom);
    if (next !== undefined) {
      const from = this.startWithComments(next);
      return { from, to: from, insert: lines.map((line) => `${line}${this.eol}`).join('') };
    }
    const end = this.lastLineEnd(after);
    return { from: end, to: end, insert: lines.map((line) => `${this.eol}${line}`).join('') };
  }

  /**
   * Add a setting before all others.
   *
   * @param written - The line to add, without its end.
   * @returns The change.
   */
  addFirst(written: string): TextEdit {
    const first = this.places.toSorted((a, b) => a.keyFrom - b.keyFrom).at(0);
    if (first === undefined) return this.addAtEnd(written);
    const from = this.lineStart(first.keyFrom);
    return { from, to: from, insert: `${this.indentAt(first.keyFrom)}${written}${this.eol}` };
  }

  /**
   * Take settings out, with every heading that has nothing left in it. Comments stay.
   *
   * @param definitions - The settings.
   * @param empty - Headings to take out that had nothing in them before.
   * @returns The changes.
   */
  remove(definitions: readonly ThemeDefinition[], empty: readonly ThemeBlock[] = []): TextEdit[] {
    const removed = new Set<Place>([...definitions, ...empty]);
    for (const block of this.source.blocks.toSorted((a, b) => b.path.length - a.path.length)) {
      const inside = this.places.filter(({ path, keyFrom }) => path.length === block.path.length + 1 && keyFrom > block.keyTo && keyFrom < block.to);
      if (inside.length > 0 && inside.every((place) => removed.has(place))) removed.add(block);
    }
    const outermost = [...removed].filter((place) => ![...removed].some((other) => isBlock(other) && place.keyFrom > other.keyTo && place.keyFrom < other.to));
    const [between, onLines] = [true, false].map((flow) => outermost.filter((place) => this.isBetweenBraces(place) === flow));
    const texts = this.source.definitions.filter((definition) => this.keepsBlankLines(definition) && !removed.has(definition));
    return [...this.withoutLinesFor(texts, onLines.map((place) => this.removeLines(place))), ...this.removeBetweenBraces(between)];
  }

  /** Take the blank lines behind removed ones out too where a text above would get them. */
  private withoutLinesFor(texts: readonly ThemeDefinition[], edits: readonly TextEdit[]): readonly TextEdit[] {
    const ends = new Set(texts.map((definition) => this.endOf(definition)));
    let reached = -1;
    return edits.toSorted((a, b) => a.from - b.from).map((edit) => {
      const isBehindText = edit.from === reached || ends.has(this.text.slice(0, edit.from).trimEnd().length);
      if (!isBehindText || edit.insert !== '') return edit;
      reached = edit.to + (/^(?:[ \t]*\r?\n)*/.exec(this.text.slice(edit.to))?.[0].length ?? 0);
      return { ...edit, to: reached };
    });
  }

  /**
   * Change a part of a name.
   *
   * @param place - Where the name is.
   * @param written - The name as the file means it.
   * @param part - What to replace in it.
   * @param quoted - The text that takes its place when the name has no quotes yet and needs them.
   * @returns The change, or `undefined` for a name with escaped characters, where the places differ.
   */
  renamed({ keyFrom, keyTo }: Pick<Place, 'keyFrom' | 'keyTo'>, written: string, part: TextEdit, quoted = part.insert): TextEdit | undefined {
    const text = this.text.slice(keyFrom, keyTo);
    const quote = /^["']/.exec(text)?.[0] ?? '';
    if (text !== `${quote}${written}${quote}`) return undefined;
    const from = keyFrom + quote.length;
    return { from: from + part.from, to: from + part.to, insert: quote === '' ? quoted : part.insert };
  }

  /**
   * The names as the file joins their words: with hyphens, unless it uses more underscores. Those in the
   * font catalogue do not count, where `bold_italic` is the only way to write it.
   */
  separator(): '-' | '_' {
    const names = this.places.filter(({ key }) => !key.startsWith('font_catalog')).map(({ path }) => path.at(-1) ?? '').join(' ');
    return names.split('_').length > names.split('-').length ? '_' : '-';
  }

  /** Add lines to a file that has no setting yet, though it may have comments. */
  private addAtEnd(lines: string): TextEdit {
    const { length } = this.text;
    return { from: length, to: length, insert: `${/[^\n]$/.test(this.text) ? this.eol : ''}${lines}${this.eol}` };
  }

  private columnInside(heading: Place): number {
    return (isBlock(heading) ? heading.childColumn : undefined) ?? this.columnOf(heading.keyFrom) + this.step();
  }

  private addBetweenBraces(block: ThemeBlock, names: readonly string[], written: string): TextEdit {
    const brace = block.to - 1;
    const added = `${names.join(': {')}: ${written}${'}'.repeat(names.length - 1)}`;
    const before = this.text.slice(0, brace).trimEnd();
    const entries = this.places.filter((place) => place.keyFrom > block.keyTo && place.keyFrom < block.to);
    const end = Math.max(this.text.indexOf('{', block.keyTo) + 1, ...entries.map((entry) => Math.max(entry.keyTo, this.endOf(entry))));
    const comments = this.commentsIn(end, brace);
    if (comments.length > 0) {
      // Behind a comment nothing can follow on the same line, so the comma goes before it and the setting below.
      let rest = this.text.slice(end, brace);
      for (const comment of comments) rest = rest.replace(comment, '');
      const comma = entries.length === 0 || rest.includes(',') ? '' : ',';
      const first = entries.find(({ keyFrom }) => this.indentAt(keyFrom).length === this.columnOf(keyFrom));
      const indent = first === undefined ? this.indentAt(block.keyFrom) + ' '.repeat(this.step()) : this.indentAt(first.keyFrom);
      return { from: end, to: before.length, insert: `${comma}${this.text.slice(end, before.length)}${this.eol}${indent}${added}` };
    }
    const joint = before.endsWith('{') ? '' : (before.endsWith(',') ? ' ' : ', ');
    return { from: before.length, to: before.length, insert: `${joint}${added}` };
  }

  private removeLines(place: Place): TextEdit {
    const from = this.lineStart(place.keyFrom);
    const end = this.lineEnd(this.endOf(place));
    const to = end + (/^\r?\n/.exec(this.text.slice(end))?.[0].length ?? 0);
    const kept = this.comments.filter((comment) => comment.from >= from && comment.from < to);
    const lines = kept.map((comment) => `${this.indentAt(comment.from)}${this.text.slice(comment.from, comment.to)}${this.eol}`);
    return { from, to, insert: lines.join('') };
  }

  /** Take entries out from between braces, with the comma that belongs to each. */
  private removeBetweenBraces(places: readonly Place[]): TextEdit[] {
    const spans: Span[] = [];
    for (const place of places.toSorted((a, b) => a.keyFrom - b.keyFrom)) {
      const end = this.endOf(place);
      const to = end + (/^\s*,\s*/.exec(this.text.slice(end))?.[0].length ?? 0);
      const previous = spans.at(-1);
      if (previous?.to === place.keyFrom) spans.splice(-1, 1, { from: previous.from, to });
      else spans.push({ from: place.keyFrom, to });
    }
    return spans.map(({ from, to }) => {
      const comma = /^\s*\}/.test(this.text.slice(to)) ? /,\s*$/.exec(this.text.slice(0, from)) : null;
      return { from: from - (comma?.[0].length ?? 0), to, insert: '' };
    });
  }

  private isBetweenBraces(place: Place): boolean {
    return this.source.blocks.some(({ flow, keyTo, to }) => flow && place.keyFrom > keyTo && place.keyFrom < to);
  }

  /** The place directly under a heading, or under none, that a setting is in. */
  private placeAround({ keyFrom }: ThemeDefinition, heading: Place | undefined): Place | undefined {
    const [depth, start, end] = heading === undefined ? [1, 0, this.text.length] : [heading.path.length + 1, heading.keyTo, this.endOf(heading)];
    if (keyFrom < start || keyFrom >= end) return undefined;
    return this.places.filter((place) => place.path.length === depth && place.keyFrom <= keyFrom).toSorted((a, b) => a.keyFrom - b.keyFrom).at(-1);
  }

  /** Where the line of a name begins, or the first of the comments right above it. */
  private startWithComments({ keyFrom }: Place): number {
    let start = this.lineStart(keyFrom);
    while (start > this.start) {
      const above = this.lineStart(start - 1);
      if (!this.text.slice(above, start).trimStart().startsWith('#')) break;
      start = above;
    }
    return start;
  }

  /** The last name that is in no other one. */
  private lastRootPlace(): Place | undefined {
    return this.places.filter(({ path }) => path.length === 1).toSorted((a, b) => a.keyFrom - b.keyFrom).at(-1);
  }

  /** Where the last thing that belongs to a name ends. */
  private endOf(place: Place): number {
    return this.text.slice(0, isBlock(place) ? place.to : place.valueTo).trimEnd().length;
  }

  private keepsBlankLines({ text }: ThemeDefinition): boolean {
    return KEEPS_BLANK_LINES.test(text);
  }

  /** Where the last line of a name ends, with the blank ones that belong to a text in it. */
  private lastLineEnd(place: Place): number {
    const end = this.endOf(place);
    const line = this.lineEnd(end);
    if (!this.source.definitions.some((definition) => this.keepsBlankLines(definition) && this.endOf(definition) === end)) return line;
    return line + (/^(?:\r?\n[ \t]*)*(?=\r?\n)/.exec(this.text.slice(line))?.[0].length ?? 0);
  }

  private step(): number {
    const block = this.source.blocks.find(({ flow, childColumn }) => !flow && childColumn !== undefined);
    return block?.childColumn === undefined ? USUAL_STEP : Math.max(1, block.childColumn - this.columnOf(block.keyFrom));
  }

  private commentsIn(from: number, to: number): string[] {
    return this.comments.filter((comment) => comment.from >= from && comment.to <= to).map((comment) => this.text.slice(comment.from, comment.to));
  }

  /** Where the line of a place begins. In the first one that is behind a byte order mark. */
  private lineStart(offset: number): number {
    return Math.max(this.start, this.text.slice(0, offset).lastIndexOf('\n') + 1);
  }

  private lineEnd(offset: number): number {
    const end = this.text.slice(offset).search(/\r?\n/);
    return end === -1 ? this.text.length : offset + end;
  }

  private columnOf(offset: number): number {
    return offset - this.lineStart(offset);
  }

  private indentAt(offset: number): string {
    const before = this.text.slice(this.lineStart(offset), offset);
    return before.slice(0, before.length - before.trimStart().length);
  }
}
