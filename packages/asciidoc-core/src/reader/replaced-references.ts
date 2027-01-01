import { MAX_VALUE_LENGTH } from '../attribute-substitution';
import type { WrittenUse } from './attribute-uses';

const REFERENCE = /(\\)?\{([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)(\\)?\}/uy;
const INLINE_DIRECTIVE = /(\\)?\{(set|counter2?):/y;
const SETS = /\{(?:set|counter2?):/;

/**
 * Whether a text sets or counts something, as it is written.
 *
 * @param text - One line or several.
 */
export const setsSomething = (text: string): boolean => SETS.test(text);

/** What to do with a reference to an attribute nobody has set, as the attribute `attribute-missing` says it. */
export type MissingPolicy = 'keep' | 'drop' | 'drop-line';

/** Says which part of a text a character is in, by any number, or null for one that stays as it is. */
export type PartFinder = (at: number) => number | null;

/** What stands for the references in a text, and what a text can change. */
export interface ReferencedValues {
  /**
   * The value of an attribute.
   *
   * @param name - What to look for, in small letters.
   * @returns Undefined for one that is not set.
   */
  get(name: string): string | undefined;
  /**
   * What stands for a reference.
   *
   * @param name - The name between its braces.
   * @returns Undefined where the attribute is not set.
   */
  referenceTo(name: string): string | undefined;
  /**
   * Carries out a `{set:}`.
   *
   * @param written - The name, with a `!` before or behind it to unset the attribute.
   * @param value - The value before any substitution.
   * @returns Whether it is to take an attribute away, be it a locked one.
   */
  setInText(written: string, value: string): boolean;
  /**
   * Counts on, or starts a counter.
   *
   * @param name - The attribute that counts.
   * @param seed - The first value, if one is asked for.
   * @returns The value the counter has now.
   */
  count(name: string, seed: string | undefined): string;
}

/** How the references in a line are replaced. */
interface Replacing {
  /** What to do with a reference to an attribute that is not set. */
  readonly missing: MissingPolicy;
  /** Finds the part a character is in; without it, all of the line is one part. */
  readonly partAt?: PartFinder;
  /** By how many characters references have made the lines above longer, where these belong to the same text. */
  readonly added?: number;
  /**
   * Takes each use in the line.
   *
   * @param use - The next one.
   */
  readonly note?: (use: WrittenUse) => void;
}

/** A `{set:}` or a counter in a line. */
interface InlineDirective {
  readonly word: string;
  /** What stands behind its first colon. */
  readonly content: string;
  /** Where its brace stands. */
  readonly start: number;
  /** Where the content starts. */
  readonly inner: number;
  /** The index behind the brace that closes it. */
  readonly end: number;
}

const ONE_PART: PartFinder = () => 0;

/** Replaces the references in one line. */
class LineOfReferences {
  private result = '';
  /** Up to where the line is in the result. */
  private copied = 0;
  private isDropped = false;
  /** The closing brace that was found last, or infinity where no other one comes. */
  private closingBrace = -1;
  private readonly partAt: PartFinder;

  constructor(private readonly text: string, private readonly values: ReferencedValues, private readonly how: Replacing) {
    this.partAt = how.partAt ?? ONE_PART;
  }

  replaced(): string | null {
    const { text } = this;
    for (let open = text.indexOf('{'); open !== -1; open = text.indexOf('{', Math.max(open + 1, this.copied))) {
      const part = this.partAt(open);
      if (part === null) continue;
      const start = text[open - 1] === '\\' && open > this.copied ? open - 1 : open;
      if (!this.takesReference(start, open)) this.takeDirective(start, part);
    }
    return this.isDropped ? null : this.result + text.slice(this.copied);
  }

  private replace(from: number, to: number, value: string): void {
    // Once they have made the text much longer, the other references stay as they are written. A single value may be longer.
    const added = (this.how.added ?? 0) + this.result.length - this.copied;
    const hasRoom = added <= 0 || added + value.length <= MAX_VALUE_LENGTH;
    this.result += this.text.slice(this.copied, from) + (hasRoom ? value : this.text.slice(from, to));
    this.copied = to;
  }

  private takesReference(start: number, open: number): boolean {
    REFERENCE.lastIndex = start;
    const reference = REFERENCE.exec(this.text);
    if (reference === null) return false;
    const [whole, before, name, behind] = reference;
    const { missing, note } = this.how;
    const to = start + whole.length;
    const value = this.values.referenceTo(name);
    if (before !== undefined || behind !== undefined) {
      this.replace(start, to, `{${name}}`);
      return true;
    }
    if (value !== undefined) this.replace(start, to, value);
    else if (missing !== 'keep') this.replace(start, to, '');
    note?.({ kind: 'reference', name, from: open, to, nameFrom: open + 1, value });
    this.isDropped ||= value === undefined && missing === 'drop-line';
    return true;
  }

  private takeDirective(start: number, part: number): void {
    INLINE_DIRECTIVE.lastIndex = start;
    const directive = INLINE_DIRECTIVE.exec(this.text);
    if (directive === null) return;
    const [opener, backslash, word] = directive;
    const inner = start + opener.length;
    const close = this.closeOf(inner, part);
    if (close === -1) return;
    const content = this.text.slice(inner, close);
    const end = close + 1;
    if (backslash !== undefined || content.endsWith('\\')) this.replace(start, end, `{${word}:${content.replace(/\\$/, '')}}`);
    else if (word === 'set') this.carryOutSet({ word, content, start, inner, end });
    else this.carryOutCounter({ word, content, start, inner, end });
  }

  /** The brace that closes a directive, which stands in the same part of the text as its start; -1 for none. */
  private closeOf(from: number, part: number): number {
    if (this.closingBrace === Infinity) return -1;
    const { text, partAt } = this;
    let brace = this.closingBrace < from ? text.indexOf('}', from) : this.closingBrace;
    while (brace !== -1 && partAt(brace) === null) brace = text.indexOf('}', brace + 1);
    this.closingBrace = brace === -1 ? Infinity : brace;
    return brace === -1 || partAt(brace) !== part ? -1 : brace;
  }

  private carryOutSet({ content, start, inner, end }: InlineDirective): void {
    const [written, value = ''] = content.split(':', 2);
    const isUnset = this.values.setInText(written, value);
    this.isDropped ||= isUnset && (this.values.get('attribute-undefined') ?? 'drop-line') === 'drop-line';
    const name = written.replace(/^!|!$/, '');
    const nameFrom = inner + (written.startsWith('!') ? 1 : 0);
    this.how.note?.({ kind: 'set', name, from: start, to: end, nameFrom, value: isUnset ? undefined : value });
    this.replace(start, end, '');
  }

  private carryOutCounter({ word, content, start, inner, end }: InlineDirective): void {
    const [name, seed] = content.split(':', 2);
    const count = this.values.count(name, seed);
    this.how.note?.({ kind: 'counter', name, from: start, to: end, nameFrom: inner, value: count });
    this.replace(start, end, word === 'counter' ? count : '');
  }
}

/**
 * Replaces the references in a line, and carries out each `{set:}` and counter in it.
 *
 * @param text - The line.
 * @param values - What stands for the references.
 * @param how - Which of them, and what becomes of those without a value.
 * @returns The line, or null where it is dropped.
 */
export const replacedReferences = (text: string, values: ReferencedValues, how: Replacing): string | null => new LineOfReferences(text, values, how).replaced();
