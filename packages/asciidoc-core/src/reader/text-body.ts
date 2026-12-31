import { AttributeValues } from './attribute-values';
import { nextCount } from './counting';

/** By name, what some attributes are when others are not looked at; null for one that is unset. */
export type Changes = ReadonlyMap<string, string | null>;

/**
 * What the render has carried out before it comes to the first text: all AsciiDoc cells of the document, and then all
 * titles with an empty id. A reading knows this at its end only.
 */
export interface ValuesAhead {
  /** What the cells leave, for those titles. */
  readonly forTitles: Changes;
  /** What both leave, for the text. */
  readonly forText: Changes;
  /** What the title of an image leaves for the text of items, terms and plain cells, which come before the rest. */
  readonly forItems: Changes;
}

const isSameChange = (one: Changes, other: Changes): boolean => one.size === other.size && [...one].every(([name, value]) => other.get(name) === value);

/**
 * Whether the render starts the text of a document in the same way.
 *
 * @param one - What was carried out before, or null for nothing.
 * @param other - The same of another reading.
 */
export function isSameAhead(one: ValuesAhead | null, other: ValuesAhead | null): boolean {
  if (one === other) return true;
  if (one === null || other === null) return false;
  return isSameChange(one.forTitles, other.forTitles) && isSameChange(one.forText, other.forText) && isSameChange(one.forItems, other.forItems);
}

/** What is left of an attribute behind the late titles, or null for nothing. */
function behindTitles(noted: string, before: string | undefined): string | null {
  if (noted === '') return null;
  const at = noted.indexOf('=');
  const given = noted.slice(at + 1);
  if (at === 0) return given;
  let value = before;
  for (let count = Number(noted.slice(0, at)); count > 0; count--) value = value ? nextCount(value) : given;
  return value ?? given;
}

/** What is left of the attributes that late titles change, from what they find. */
const behindLateTitles = (titles: AttributeValues, before: AttributeValues): Array<readonly [string, string | null]> =>
  [...titles.toMap()].map(([name, noted]) => [name, behindTitles(noted, before.get(name))]);

/** What the text below a header starts with, and what comes before it although it stands further down. */
export class TextBody {
  /**
   * Whether a late title has changed something at its own place, for want of knowing it before. Such a title is replaced
   * after all has been read.
   */
  hasChanged = false;

  private constructor(
    /** The attributes at the end of the header. */
    readonly start: AttributeValues,
    /** The same with what cells have counted since. */
    readonly cells: AttributeValues,
    /** The names the body has set, each with whether a late title did. */
    private readonly set: AttributeValues,
    /**
     * By name, what late titles do. `=v` sets it to `v`. `3=1` counts on three times from what is there by then, and starts
     * with `1` where nothing is. An empty text unsets it.
     */
    private readonly titles: AttributeValues,
    /**
     * What the PDF has instead, as `=` and the value or nothing where it has none. Asciidoctor in Ruby carries out cells and
     * titles at their own place, so that this holds what comes ahead of the text until the text comes to it.
     */
    private readonly inPdf: AttributeValues,
    /** Whether the text has started with what cells and late titles leave, so that nothing of it counts again. */
    readonly isAhead: boolean,
  ) {}

  /**
   * Starts a text.
   *
   * @param values - The attributes at the end of the header.
   * @param isAhead - Whether the text starts with what cells and late titles leave.
   */
  static below(values: AttributeValues, isAhead: boolean): TextBody {
    return new TextBody(values.copy(), values.copy(), new AttributeValues(), new AttributeValues(), new AttributeValues(), isAhead);
  }

  /** The same once more, on which nothing done to this one has an effect. */
  copy(): TextBody {
    const copy = new TextBody(this.start, this.cells.copy(), this.set.copy(), this.titles.copy(), this.inPdf.copy(), this.isAhead);
    copy.hasChanged = this.hasChanged;
    return copy;
  }

  /** All that it keeps values in. */
  get parts(): readonly AttributeValues[] {
    return [this.start, this.cells, this.set, this.titles, this.inPdf];
  }

  /**
   * Notes that an entry or a text has set or unset an attribute, which is the same in the PDF from there on.
   *
   * @param name - Its name, in small letters.
   */
  noteSet(name: string): void {
    this.set.set(name, '');
    this.inPdf.delete(name);
  }

  /**
   * Whether the text has set an attribute itself, be it in a late title.
   *
   * @param name - Its name, in small letters.
   */
  hasSet(name: string): boolean {
    return this.set.has(name);
  }

  /**
   * Notes what a late title sets.
   *
   * @param name - The attribute, in small letters.
   * @param value - What it is set to, or undefined to unset it.
   * @returns Whether that counts, which it does not where the text has set the attribute further up.
   */
  noteInTitle(name: string, value: string | undefined): boolean {
    this.titles.set(name, value === undefined ? '' : `=${value}`);
    return this.setsInTitle(name);
  }

  /**
   * Notes that a late title counts. How far the counter gets is known once all cells have counted.
   *
   * @param name - The attribute that counts, in small letters.
   * @param seed - The first value, if one is asked for.
   * @param value - What it has come to at the place of the title.
   * @returns What {@link TextBody.noteInTitle} gives.
   */
  noteCountInTitle(name: string, seed: string | undefined, value: string | undefined): boolean {
    const [, times, given] = /^(\d*)=(.*)/su.exec(this.titles.get(name) ?? '0=') ?? [];
    if (!times) return this.noteInTitle(name, value);
    this.titles.set(name, `${Number(times) + 1}=${given || (seed ?? '1')}`);
    return this.setsInTitle(name);
  }

  private setsInTitle(name: string): boolean {
    if (this.set.get(name) === '') return false;
    this.set.set(name, 'late');
    return true;
  }

  /**
   * What the PDF has of an attribute, where that is something else than on the page.
   *
   * @param name - Its name, in small letters.
   * @returns The value, or none; null where the PDF has what the page has.
   */
  inPdfOnly(name: string): { readonly value: string | undefined } | null {
    const kept = this.inPdf.get(name);
    if (kept === undefined) return null;
    return { value: kept === '' ? undefined : kept.slice(1) };
  }

  /**
   * Notes what the PDF has of an attribute.
   *
   * @param name - Its name, in small letters.
   * @param value - The value there, or undefined for none.
   * @param onPage - The same on the page.
   */
  setInPdf(name: string, value: string | undefined, onPage: string | undefined): void {
    if (onPage === value) this.inPdf.delete(name);
    else this.inPdf.set(name, value === undefined ? '' : `=${value}`);
  }

  /**
   * What cells and late titles leave for the text that comes after them on the page.
   *
   * @param early - The same for the text of items and cells, which is replaced before all other.
   * @returns Null where they leave nothing.
   */
  aheadWith(early: TextBody): ValuesAhead | null {
    const { start, cells, titles } = this;
    const forTitles = new Map<string, string | null>();
    for (const [name, value] of cells.isSameAs(start) ? [] : cells.toMap()) {
      if (start.get(name) !== value) forTitles.set(name, value);
    }
    // What the page starts with is what both kinds of text are compared with.
    const differsFromStart = ([name, value]: readonly [string, string | null]): boolean => (start.get(name) ?? null) !== value;
    const all = {
      forTitles,
      forText: new Map([...new Map([...forTitles, ...behindLateTitles(titles, cells)])].filter((change) => differsFromStart(change))),
      forItems: new Map(behindLateTitles(early.titles, start).filter((change) => differsFromStart(change))),
    };
    const isNothing = Object.values(all).every(({ size }) => size === 0);
    // Where a text above a late title has changed what the title sets back, its own place is still the wrong one.
    const hasTitles = !titles.isSameAs(new AttributeValues());
    const isLate = hasTitles && (this.isAhead || this.hasChanged || early.hasChanged);
    return isNothing && !isLate ? null : all;
  }
}
