import { builtInCharacterAttribute, MAX_VALUE_LENGTH } from '../attribute-substitution';
import { MAX_INCLUDE_DEPTH } from './include-selection';
import { AttributeValues, type ValueLayer } from './attribute-values';
import { isComparison, type ConditionAnswers } from './conditions';
import { changeBackend, changeDoctype, DEFAULT_DOCTYPE, defaultsBeside, MAN_PAGE } from './output-attributes';
import { passthroughsIn, rangeAt } from './passthroughs';
import type { SourceLine } from './source-line';
import { NORMAL_SUBSTITUTIONS, resolveSubstitutions, type Substitution } from './substitutions';

/** What to do with a reference to an attribute nobody has set, as the attribute `attribute-missing` says it. */
type MissingPolicy = 'keep' | 'drop' | 'drop-line';

/** Says which part of a text a character is in, by any number, or null for one that stays as it is. */
type PartFinder = (at: number) => number | null;

/** To try what would become of a text, with nothing carried out. */
interface Trial {
  /** What the text itself would set and unset. */
  readonly changes: Map<string, boolean>;
  /** Attributes that may have a value when the text is rendered, although they have none now. */
  readonly mayBeSet: Pick<ReadonlySet<string>, 'has'>;
}

/** How the references in a line are replaced. */
interface Replacing {
  readonly partAt?: PartFinder;
  readonly trial?: Trial;
}

/** Looks up what is set or unset whatever the document says. */
export type AnswerSource = Pick<ConditionAnswers, 'get'>;

const NOTHING_ANSWERED: AnswerSource = new Map();

const NO_NAMES: ReadonlySet<string> = new Set();

/** The attribute that is there when the other is not: whether the title of the document is shown. */
const COUNTERPARTS = [['notitle', 'showtitle'], ['showtitle', 'notitle']] as const;

/** An attribute after the document has set or unset it. */
export interface StoredAttribute {
  /** In small letters, as Asciidoctor keeps it. */
  readonly name: string;
  /** Null where it was unset. */
  readonly value: string | null;
}

const REFERENCE = /(\\)?\{([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)(\\)?\}/uy;
const INLINE_DIRECTIVE = /(\\)?\{(set|counter2?):/y;
const NOT_IN_A_NAME = /[^\p{Alphabetic}\p{N}\p{Pc}-]/gu;
const PASSED_VALUE = /^pass:([a-z]+(?:,[a-z-]+)*)?\[/;

/** Drops the lines as well that a passthrough joins to one that is dropped, by going over the break between them. */
function dropAllJoined(lines: readonly SourceLine[], dropped: Map<SourceLine, readonly [number, number]>, isInPassthrough: (at: number) => boolean): void {
  let joined: Array<readonly [SourceLine, readonly [number, number]]> = [];
  let start = 0;
  for (const line of lines) {
    const end = start + line.text.length + 1;
    joined.push([line, [start, end]]);
    start = end;
    if (isInPassthrough(end - 1)) continue;
    if (joined.some(([one]) => dropped.has(one))) for (const [one, range] of joined) dropped.set(one, range);
    joined = [];
  }
}

/** What an AsciiDoc cell may set although the document around it has (`document.js`, the setup of nested documents). */
const FREE_IN_A_CELL: ReadonlySet<string> = new Set(['compat-mode', 'doctype', 'notitle', 'showtitle', 'toc', 'toc-placement', 'toc-position']);

/** The names under which Asciidoctor keeps an attribute that has an older name. */
const CURRENT_NAMES: ReadonlyMap<string, string> = new Map([['numbered', 'sectnums'], ['hardbreaks', 'hardbreaks-option']]);

/** What Asciidoctor sets in every document that has not set it from outside (`DEFAULT_ATTRIBUTES`, `document.js`). */
const DEFAULTS: ReadonlyMap<string, string> = new Map([
  ['asciidoctor', ''], ['attribute-missing', 'skip'], ['attribute-undefined', 'drop-line'], ['prewrap', ''], ['sectids', ''], ['toc-placement', 'auto'],
  ['appendix-caption', 'Appendix'], ['appendix-refsig', 'Appendix'], ['caution-caption', 'Caution'], ['chapter-refsig', 'Chapter'], ['example-caption', 'Example'], ['figure-caption', 'Figure'],
  ['important-caption', 'Important'], ['last-update-label', 'Last updated'], ['note-caption', 'Note'], ['part-refsig', 'Part'], ['section-refsig', 'Section'], ['table-caption', 'Table'],
  ['tip-caption', 'Tip'], ['toc-title', 'Table of Contents'], ['untitled-label', 'Untitled'], ['version-label', 'Version'], ['warning-caption', 'Warning'],
  ['asciidoctor-version', '4.4.0'], ['max-include-depth', String(MAX_INCLUDE_DEPTH)], ['stylesdir', '.'],
  // What the machine and the moment of the render decide. They are there without a value unless the host gives one.
  ...['docdir', 'user-home', 'docdate', 'doctime', 'docdatetime', 'docyear', 'localdate', 'localtime', 'localdatetime', 'localyear'].map((name) => [name, ''] as const),
]);

/** What says how the document is rendered, which no entry changes. */
const ALWAYS_LOCKED: ReadonlySet<string> = new Set(['asciidoctor', 'asciidoctor-version', 'docdir', 'max-include-depth', 'user-home']);

/** What Asciidoctor sets when it is missing, although the render has unset it. */
const SET_ANYWAY: ReadonlySet<string> = new Set([
  ...ALWAYS_LOCKED, 'doctype', `doctype-${DEFAULT_DOCTYPE}`, 'stylesdir', 'iconsdir', 'outfilesuffix', 'htmlsyntax', 'docdate', 'doctime', 'docdatetime', 'docyear', 'localdate', 'localtime', 'localdatetime', 'localyear',
]);

/** On which side of the page each way to ask for it puts the table of contents. */
const CONTENTS_SIDES: ReadonlyMap<string, string> = new Map([
  ['left', 'left'], ['<', 'left'], ['&lt;', 'left'], ['right', 'right'], ['>', 'right'], ['&gt;', 'right'], ['top', 'top'], ['^', 'top'], ['bottom', 'bottom'], ['v', 'bottom'],
]);

/**
 * What the name of an attribute entry means (`Parser.storeAttribute`).
 *
 * @param written - The name as it is written, with a `!` before or behind it to unset the attribute.
 * @returns The name in small letters and without what no name can have. Asciidoctor may keep it under another one.
 */
export function readEntryName(written: string): { readonly name: string; readonly isUnset: boolean } {
  const isUnset = written.endsWith('!') || written.startsWith('!');
  const bare = written.endsWith('!') ? written.slice(0, -1) : (isUnset ? written.slice(1) : written);
  const name = bare.replaceAll(NOT_IN_A_NAME, '').toLowerCase();
  return { name, isUnset };
}

/** The same under the name Asciidoctor keeps the attribute under. */
function readKeptName(written: string): { readonly name: string; readonly isUnset: boolean } {
  const { name, isUnset } = readEntryName(written);
  return { name: CURRENT_NAMES.get(name) ?? name, isUnset };
}

/** The whole number a text starts with, or 0, which is how the Ruby of Asciidoctor reads one. */
function wholeNumber(text: string): number {
  const number = Number.parseInt(text, 10);
  return Number.isNaN(number) ? 0 : number;
}

/**
 * Replaces the characters HTML gives a meaning, as Asciidoctor does in every value it keeps.
 *
 * @param text - The text as it is written.
 * @returns The text with entities.
 */
export const withEntities = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The attributes that stand for a character Asciidoctor writes as an entity (`INTRINSIC_ATTRIBUTES`, `constants.js`). */
const ENTITIES: ReadonlyMap<string, string> = new Map([
  ['plus', '&#43;'], ['nbsp', '&#160;'], ['deg', '&#176;'], ['zwsp', '&#8203;'], ['quot', '&#34;'], ['apos', '&#39;'], ['lsquo', '&#8216;'], ['rsquo', '&#8217;'], ['ldquo', '&#8220;'], ['rdquo', '&#8221;'],
  ['wj', '&#8288;'], ['brvbar', '&#166;'], ['pp', '&#43;&#43;'], ['cpp', 'C&#43;&#43;'], ['cxx', 'C&#43;&#43;'],
]);

/**
 * Puts characters in the place of the numbered entities such attributes stand for, to name a file. Asciidoctor.js looks
 * for a file with the entity in its name, which nobody has.
 *
 * @param text - A target with its references replaced.
 * @returns The name of the file.
 */
export const withCharacters = (text: string): string => text.replaceAll(/&#(\d{2,4});/g, (_, code: string) => String.fromCodePoint(Number(code)));

/**
 * Gives a text as the page shows it.
 *
 * @param text - One with the entities of {@link withEntities} or of attributes in it.
 * @returns It with the characters they stand for.
 */
export const asShown = (text: string): string => withCharacters(text).replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

/** The last letters and digit of their kind, after which a count starts over and moves on the character before. */
const LAST_OF_KIND: ReadonlyMap<string, string> = new Map([['z', 'a'], ['Z', 'A'], ['9', '0']]);

const LAST_CHARACTER = 0x10_FF_FF;

const characterAfter = (character: string): string => String.fromCodePoint(Math.min(LAST_CHARACTER, Number(character.codePointAt(0)) + 1));

/** The value of a counter after this one: the next number, or `b` after `a` and `ba` after `az` (`nextval`). */
function nextCount(value: string): string {
  const number = Number.parseInt(value, 10);
  if (String(number) === value) return String(number + 1);
  // From the end, and without taking the value apart: it can be long, and there can be many counts of it.
  let carried: string | null = null;
  let behind = '';
  for (let index = value.length - 1; index >= 0; index--) {
    const character = value.charAt(index);
    if (!/^[a-z\d]$/i.test(character)) {
      behind = character + behind;
      continue;
    }
    const first = LAST_OF_KIND.get(character);
    if (first === undefined) return value.slice(0, index) + characterAfter(character) + behind;
    behind = first + behind;
    carried ??= first;
  }
  if (carried !== null) return (carried === '0' ? '1' : carried) + behind;
  const [start, last = start] = value.slice(-2);
  return value.slice(0, value.length - last.length) + characterAfter(last);
}

/**
 * Puts what conditions were told in the place of some attributes.
 *
 * @param attributes - The attributes as the document leaves them.
 * @param answers - What was told, comparisons among it.
 * @returns The attributes as the document finds them.
 */
export function withAnswers(attributes: ReadonlyMap<string, string>, answers: ConditionAnswers): ReadonlyMap<string, string> {
  const all = new Map(attributes);
  for (const [name, answer] of answers) {
    if (ALWAYS_LOCKED.has(name) || isComparison(name)) continue;
    if (answer === false) all.delete(name);
    else all.set(name, answer === true ? '' : answer);
  }
  return all;
}

/**
 * The attributes of a document at the line that is being read, with the rules for setting them. What the render sets
 * from outside is locked, a relative level offset counts on from the one in force, and the doctype has flags of its own.
 */
export class DocumentAttributes {
  /** The counts of locked attributes, which go on although the attributes stay as they are. */
  private lockedCounts = new AttributeValues();
  private isInHeader = true;
  /**
   * For the attributes the text sees: those at the end of the header with what cells have counted since, and the names
   * the body has set, without a value. Asciidoctor.js renders all AsciiDoc cells of a document before anything else in its body.
   */
  private body: { readonly cells: AttributeValues; readonly set: AttributeValues } | null = null;
  private currentDoctype: string;
  /** Whether the header has set `title`, which the render forgets, though not for the text of items and cells. */
  private hadTitle = false;
  /** The names a `{set:}` or a counter in a text has changed, without a value. */
  private changedInText = new AttributeValues();
  /** By id, the numbers of the footnotes in titles so far. A cell keeps its own. */
  private footnotes = new AttributeValues();

  /**
   * Takes the attributes as they are to start with.
   *
   * @param values - The attributes and their values.
   * @param locked - The names no entry of the document changes.
   * @param counters - The attributes that keep the counters: for a cell of a table, those of the document around it.
   * @param answers - What is found in place of some attributes. Entries still set these, but nobody sees it.
   */
  private constructor(private readonly values: AttributeValues, private locked: Pick<ReadonlySet<string>, 'has'>, private readonly counters: DocumentAttributes | null, private readonly answers: AnswerSource) {
    this.currentDoctype = values.get('doctype') || DEFAULT_DOCTYPE;
  }

  /**
   * The attributes a document starts with.
   *
   * @param given - What the render sets before the document. What Asciidoctor itself sets in every document is added.
   * @param locked - The names no entry of the document changes.
   * @param unset - The names of what is added that the file around this one has unset.
   * @param answers - What is found in place of some attributes, as if the render had set or unset them for good.
   * @returns The attributes at the first line.
   */
  static ofDocument(given: ReadonlyMap<string, string>, locked: ReadonlySet<string>, unset: ReadonlySet<string>, answers = NOTHING_ANSWERED): DocumentAttributes {
    const renamed = new Map([...given].map(([name, value]) => [CURRENT_NAMES.get(name) ?? name, value]));
    const isManPage = given.get('backend') === MAN_PAGE;
    if (isManPage) renamed.set('doctype', MAN_PAGE);
    const values = new Map([...DEFAULTS, ...defaultsBeside(renamed), ...renamed]);
    // An older name stays next to the current one only where the render locks it.
    for (const [name, value] of given) if (CURRENT_NAMES.has(name) && locked.has(name)) values.set(name, value);
    // What the render has unset is locked without a value, and is not there although Asciidoctor has one for it.
    for (const name of locked) if (!given.has(name) && !SET_ANYWAY.has(name)) values.delete(name);
    for (const name of unset) if (!renamed.has(name)) values.delete(name);
    const allLocked = new Set([...[...locked].map((name) => CURRENT_NAMES.get(name) ?? name), ...ALWAYS_LOCKED, ...(given.has('embedded') ? ['embedded'] : []), ...(isManPage ? ['doctype'] : [])]);
    // What the render says of one of the two it says of the other as well.
    const [said, other] = COUNTERPARTS.find(([name]) => given.has(name) || locked.has(name)) ?? [];
    if (said !== undefined && other !== undefined) {
      values.delete(other);
      if (locked.has(said)) allLocked.add(other);
      else allLocked.delete(other);
      if (!given.has(said)) values.set(other, '');
    } else if (given.has('embedded')) values.set('notitle', '');
    return new DocumentAttributes(new AttributeValues(values), allLocked, null, answers);
  }

  /** The attributes and their values as the document leaves them, without what is found in their place. */
  get all(): ReadonlyMap<string, string> {
    return this.values.toMap();
  }

  /** What these share with their copies, to find out how much memory they take together. */
  get shared(): readonly ValueLayer[] {
    return [this.values, this.lockedCounts, this.changedInText, this.footnotes, ...(this.body === null ? [] : [this.body.cells, this.body.set])].flatMap((values) => values.shared);
  }

  /** What kind of document this is. Only the header decides it; an entry further down sets no more than the name. */
  get doctype(): string {
    const answer = this.answerTo('doctype');
    return typeof answer === 'string' ? answer : this.currentDoctype;
  }

  /** What is found in place of an attribute, or undefined where the document decides. A cell may set some again. */
  private answerTo(name: string): boolean | string | undefined {
    return ALWAYS_LOCKED.has(name) || (this.counters !== null && FREE_IN_A_CELL.has(name)) ? undefined : this.answers.get(name);
  }

  /** How many levels a title moves down. */
  get levelOffset(): number {
    return this.numberIn('leveloffset');
  }

  /**
   * The whole number the value of an attribute starts with.
   *
   * @param name - What to look for, in small letters.
   * @returns 0 without a number or a value.
   */
  numberIn(name: string): number {
    return wholeNumber(this.get(name) ?? '');
  }

  /**
   * Whether an attribute is set, be it to nothing.
   *
   * @param name - What to look for, in small letters.
   * @returns False for one that was never set or is unset.
   */
  has(name: string): boolean {
    return this.get(name) !== undefined;
  }

  /**
   * The value of an attribute.
   *
   * @param name - What to look for, in small letters.
   * @returns Undefined for one that is not set.
   */
  get(name: string): string | undefined {
    const answer = this.answerTo(name);
    if (answer === undefined) return this.values.get(name);
    return answer === true ? '' : answer || undefined;
  }

  /**
   * Whether the entries of the document leave an attribute as it is.
   *
   * @param name - What to look for, in small letters.
   * @returns True for what the render sets from outside.
   */
  isLocked(name: string): boolean {
    return this.locked.has(name);
  }

  /**
   * Ends the header, after which the doctype stays what it is and some attributes stand in another way than they were
   * written (`Document._saveAttributes`).
   */
  endHeader(): void {
    this.isInHeader = false;
    const { values, locked } = this;
    // The body may number its sections or not, whatever the render says, unless that forbids the numbers.
    if (this.counters === null && this.has('sectnums')) this.locked = { has: (name) => name !== 'sectnums' && locked.has(name) };
    const title = this.get('title');
    if (title && !this.has('doctitle')) values.set('doctitle', title);
    this.placeContents();
    const icons = this.get('icons');
    if (icons && icons !== 'font' && !this.has('icontype')) {
      values.set('icons', '');
      if (icons !== 'image') values.set('icontype', icons);
    }
    const language = this.get('language');
    if (language !== undefined && this.has('compat-mode')) values.set('source-language', language);
  }

  /** Where the render puts the table of contents, or null where nothing asks for one; as the header leaves it. */
  get contentsPlacement(): 'auto' | 'preamble' | 'macro' | null {
    const placement = this.get('toc-placement');
    if (!this.has('toc')) return null;
    return placement === 'preamble' || placement === 'macro' ? placement : 'auto';
  }

  /** Splits what `toc` or `toc2` asks for into where the table of contents stands and on which side. */
  private placeContents(): void {
    const { values } = this;
    const asked = this.has('toc2') ? 'left' : this.get('toc');
    if (asked === undefined) return;
    values.delete('toc2');
    const placement = this.get('toc-placement') ?? 'macro';
    const position = (placement === 'auto' ? this.get('toc-position') : placement) || asked;
    values.set('toc', '');
    if (position === '') return;
    const side = CONTENTS_SIDES.get(position);
    const isInText = position === 'preamble' || position === 'macro';
    values.set('toc-placement', isInText ? position : 'auto');
    if (isInText) values.set('toc-position', 'content');
    else if (side === undefined) values.delete('toc-position');
    else values.set('toc-position', side);
    if (side !== undefined && !this.has('toc-class')) values.set('toc-class', 'toc2');
  }

  /**
   * The attributes the text of the document sees, which start from those at the end of the header.
   *
   * @param counters - The attributes that keep its counters: for a cell, those the text around it sees.
   * @returns The copy, on which nothing done to these has an effect.
   */
  forText(counters: DocumentAttributes | null): DocumentAttributes {
    const text = new DocumentAttributes(this.values.copy(), this.locked, counters, this.answers);
    text.isInHeader = false;
    text.hadTitle = this.has('title');
    text.values.delete('title');
    text.body = { cells: text.values.copy(), set: new AttributeValues() };
    return text;
  }

  /**
   * The same attributes once more, to go on with for a while without an effect on these or on their counters.
   *
   * @param answers - What is found in place of some of them; what is found here by default.
   * @returns New ones, which start where these are.
   */
  copy(answers = this.answers): DocumentAttributes {
    const copy = new DocumentAttributes(this.values.copy(), this.locked, this.counters?.copy() ?? null, answers);
    copy.currentDoctype = this.currentDoctype;
    copy.lockedCounts = this.lockedCounts.copy();
    copy.isInHeader = this.isInHeader;
    copy.hadTitle = this.hadTitle;
    copy.changedInText = this.changedInText.copy();
    copy.footnotes = this.footnotes.copy();
    copy.body = this.body && { cells: this.body.cells.copy(), set: this.body.set.copy() };
    return copy;
  }

  /**
   * A copy that finds something else in place of one attribute.
   *
   * @param name - Its name, in small letters.
   * @param answer - What is found there.
   * @returns The copy, which has all other answers these have.
   */
  copyWith(name: string, answer: boolean | string): DocumentAttributes {
    return this.copy({ get: (key) => (key === name ? answer : this.answers.get(key)) });
  }

  /** The same without what is found in place of some attributes, to keep and to go on from with other such answers. */
  snapshot(): DocumentAttributes {
    return this.copy(NOTHING_ANSWERED);
  }

  /**
   * Whether all that is read from here on finds the same, be it asked for the same attributes in place of these or not.
   *
   * @param other - The attributes of a document, and not of a cell in it, as these are.
   * @returns False as soon as one thing differs, and be it one that a value hides.
   */
  isSameAs(other: DocumentAttributes): boolean {
    if (this === other) return true;
    if (this.currentDoctype !== other.currentDoctype || this.hadTitle !== other.hadTitle || this.isLocked('sectnums') !== other.isLocked('sectnums') || !this.values.isSameAs(other.values)) return false;
    return this.lockedCounts.isSameAs(other.lockedCounts) && this.changedInText.isSameAs(other.changedInText) && this.footnotes.isSameAs(other.footnotes) && this.isSameBodyAs(other);
  }

  private isSameBodyAs({ body }: DocumentAttributes): boolean {
    if (this.body === null || body === null) return this.body === body;
    return this.body.set.isSameAs(body.set) && this.body.cells.isSameAs(body.cells);
  }

  /** The attributes an AsciiDoc cell of a table starts with: those of the document, nearly all of them locked. */
  forCell(): DocumentAttributes {
    const { locked } = this;
    const around = this.values.copy();
    const values = this.values.copy();
    const isCompatible = this.has('compat-mode');
    const isSetAround = (name: string): boolean => (this.answerTo(name) ?? around.has(name)) !== false;
    for (const name of [...FREE_IN_A_CELL, 'doctitle']) if (name !== 'compat-mode' && name !== 'doctype') values.delete(name);
    values.set('toc-placement', 'auto');
    values.set('notitle', '');
    // It may set that mode itself, and starts with what is found around it.
    if (!isCompatible) values.delete('compat-mode');
    else if (!values.has('compat-mode')) values.set('compat-mode', '');
    const cell = new DocumentAttributes(values, { has: (name) => !FREE_IN_A_CELL.has(name) && (locked.has(name) || isSetAround(name)) }, this, this.answers);
    cell.setDoctype(DEFAULT_DOCTYPE);
    return cell;
  }

  /** Sets what is read from the title, the author and the revision, and not from an entry. */
  setFromHeader(name: string, value: string): void {
    this.values.set(name, value);
  }

  /** Sets or unsets an attribute as an entry further up left it, for the text below that entry. */
  replay({ name, value }: StoredAttribute): void {
    if (name === 'showtitle' && !this.locked.has('notitle')) this.replay({ name: 'notitle', value: value === null ? '' : null });
    this.body?.set.set(name, '');
    this.changedInText.delete(name);
    if (value === null) this.values.delete(name);
    else this.values.set(name, value);
  }

  /**
   * Sets or unsets an attribute as an entry does (`Parser.storeAttribute`).
   *
   * @param written - The name as it is written, with a `!` before or behind it to unset it.
   * @param value - The value before any substitution.
   * @returns The attribute as it is now, or null where it is locked and stays as it was.
   */
  store(written: string, value: string): StoredAttribute | null {
    const { name, isUnset } = readKeptName(written);
    if (name === 'showtitle') this.store(isUnset ? 'notitle' : 'notitle!', '');
    if (this.locked.has(name) || (name === 'compat-mode' && !this.isInHeader)) return null;
    this.body?.set.set(name, '');
    if (isUnset) {
      this.values.delete(name);
      return { name, value: null };
    }
    const stored = this.valueOf(name === 'leveloffset' ? this.offsetAfter(value) : value).slice(0, MAX_VALUE_LENGTH);
    if (name === 'doctype' && this.isInHeader) this.setDoctype(stored);
    else if (name === 'backend' && this.isInHeader) changeBackend(this.values, stored, this.currentDoctype, this.locked.has('outfilesuffix'));
    else this.values.set(name, stored);
    return { name, value: stored };
  }

  /**
   * Replaces the references to attributes in a text, and carries out the `{set:}` and `{counter:}` in it
   * (`Substitutors.subAttributes`).
   *
   * @param text - The text, which can have several lines.
   * @param missing - What to do with a reference to an attribute that is not set.
   * @returns The text without the lines that are to be dropped.
   */
  substitute(text: string, missing?: MissingPolicy): string {
    return this.substituteOrDrop(text, missing) ?? '';
  }

  /**
   * The same for a text whose block goes with its last line.
   *
   * @param text - The text, which can have several lines.
   * @param missing - What to do with a reference to an attribute that is not set.
   * @returns The text, or null where every line of it is to be dropped.
   */
  substituteOrDrop(text: string, missing: MissingPolicy = this.missingPolicy): string | null {
    if (!text.includes('{')) return text;
    const lines: string[] = [];
    let length = 0;
    for (const written of text.split('\n')) {
      const line = this.replaceReferences(written, missing);
      if (line === null) continue;
      lines.push(line);
      length += line.length;
      // What is longer is cut in the end, and each line could be a long value.
      if (length > MAX_VALUE_LENGTH) break;
    }
    return lines.length === 0 ? null : lines.join('\n');
  }

  /**
   * The lines of a text without those the render drops, for an unknown reference in them or a `{set:}` that unsets an
   * attribute. Nothing in the lines is carried out.
   *
   * @param lines - The whole text.
   * @param steps - What is done to it.
   * @returns The lines that are shown.
   */
  linesShown(lines: readonly SourceLine[], steps = NORMAL_SUBSTITUTIONS): readonly SourceLine[] {
    return this.linesLeft(lines, steps, NO_NAMES);
  }

  /**
   * The same for the text of an item, a block title or a cell. The render replaces their references ahead of those in
   * paragraphs, so that no line is dropped for an attribute that a text further up has set or unset.
   *
   * @param lines - The whole text.
   * @param steps - What is done to it.
   * @returns The lines that are shown, or may be.
   */
  linesOfEarlyText(lines: readonly SourceLine[], steps = NORMAL_SUBSTITUTIONS): readonly SourceLine[] {
    return this.linesLeft(lines, steps, this.changedInText);
  }

  private linesLeft(lines: readonly SourceLine[], steps: readonly Substitution[], mayBeSet: Trial['mayBeSet']): readonly SourceLine[] {
    const dropped = this.replaceInLines(lines, steps, { changes: new Map(this.hadTitle ? [['title', true]] : []), mayBeSet });
    return dropped.size === 0 ? lines : lines.filter((line) => !dropped.has(line));
  }

  /**
   * Carries out every `{set:}` and counter in a text.
   *
   * @param lines - The whole text.
   * @param steps - What is done to it. Passthroughs belong to the step for macros.
   */
  carryOut(lines: readonly SourceLine[], steps = NORMAL_SUBSTITUTIONS): void {
    this.replaceInLines(lines, steps);
  }

  /** Replaces the references in a text, outside its passthroughs, and says which lines are dropped for it. */
  private replaceInLines(lines: readonly SourceLine[], steps: readonly Substitution[], trial?: Trial): ReadonlySet<SourceLine> {
    if (lines.every((line) => !line.text.includes('{'))) return new Set();
    const passthroughs = steps.includes('macros') ? passthroughsIn(lines.map((line) => line.text).join('\n'), this.has('compat-mode')) : { all: [], replaced: [] };
    // Gives the lines that are dropped, by where they start and end in the text.
    const replace = (partAt: PartFinder): Map<SourceLine, readonly [number, number]> => {
      const found = new Map<SourceLine, readonly [number, number]>();
      let start = 0;
      for (const line of lines) {
        const from = start;
        start += line.text.length + 1;
        if (line.text.includes('{') && this.replaceReferences(line.text, this.missingPolicy, { partAt: (at) => partAt(from + at), trial }) === null) found.set(line, [from, start]);
      }
      return found;
    };
    const dropped = steps.includes('attributes') ? replace((at) => (rangeAt(passthroughs.all, at) === -1 ? 0 : null)) : new Map<SourceLine, readonly [number, number]>();
    if (dropped.size > 0 && passthroughs.all.length > 0) dropAllJoined(lines, dropped, (at) => rangeAt(passthroughs.all, at) !== -1);
    const droppedLines = new Set(dropped.keys());
    if (trial !== undefined) return droppedLines;
    // A passthrough goes with the line it starts on.
    const droppedRanges = [...dropped.values()].toSorted(([one], [other]) => one - other);
    const replaced = passthroughs.replaced.filter(([from]) => rangeAt(droppedRanges, from) === -1);
    if (replaced.length === 0) return droppedLines;
    // What a passthrough sets comes last, and what is dropped in it leaves the line around it.
    replace((at) => {
      const part = rangeAt(replaced, at);
      return part === -1 ? null : part;
    });
    return droppedLines;
  }

  /** Replaces the references in a line; null where the line is dropped. */
  private replaceReferences(text: string, missing: MissingPolicy, { partAt = () => 0, trial }: Replacing = {}): string | null {
    let result = '';
    let copied = 0;
    let isDropped = false;
    const replace = (from: number, to: number, value: string): void => {
      // Many references to a long value would fill the memory.
      if (result.length < MAX_VALUE_LENGTH) result += text.slice(copied, from) + value;
      copied = to;
    };
    // The end of a directive stands in the same part of the text as its start.
    let braced = -1;
    const closeOf = (from: number, part: number): number => {
      if (braced < from) braced = text.indexOf('}', from);
      while (braced !== -1 && partAt(braced) === null) braced = text.indexOf('}', braced + 1);
      if (braced === -1) braced = Infinity;
      return braced !== Infinity && partAt(braced) === part ? braced : -1;
    };
    for (let open = text.indexOf('{'); open !== -1; open = text.indexOf('{', Math.max(open + 1, copied))) {
      const part = partAt(open);
      if (part === null) continue;
      const start = text[open - 1] === '\\' && open > copied ? open - 1 : open;
      REFERENCE.lastIndex = start;
      const reference = REFERENCE.exec(text);
      if (reference !== null) {
        const [whole, before, name, behind] = reference;
        const value = this.referenceTo(name, trial);
        if (before !== undefined || behind !== undefined) replace(start, start + whole.length, `{${name}}`);
        else if (value !== undefined) replace(start, start + whole.length, value);
        else if (missing !== 'keep') replace(start, start + whole.length, '');
        isDropped ||= before === undefined && behind === undefined && value === undefined && missing === 'drop-line';
        continue;
      }
      INLINE_DIRECTIVE.lastIndex = start;
      const directive = INLINE_DIRECTIVE.exec(text);
      const close = directive === null ? -1 : closeOf(INLINE_DIRECTIVE.lastIndex, part);
      if (directive === null || close === -1) continue;
      const content = text.slice(start + directive[0].length, close);
      if (directive[1] !== undefined || content.endsWith('\\')) {
        replace(start, close + 1, `{${directive[2]}:${content.replace(/\\$/, '')}}`);
        continue;
      }
      const [name, value] = content.split(':', 2);
      if (directive[2] === 'set') {
        const isUnset = this.setInText(name, value ?? '', trial);
        isDropped ||= isUnset && (this.get('attribute-undefined') ?? 'drop-line') === 'drop-line';
      }
      const count = directive[2] === 'set' ? '' : this.count(name, value, trial);
      replace(start, close + 1, directive[2] === 'counter' ? count : '');
    }
    return isDropped ? null : result + text.slice(copied);
  }

  /** What stands for a reference, or undefined where the attribute is not set. */
  private referenceTo(name: string, trial?: Trial): string | undefined {
    const key = name.toLowerCase();
    const tried = trial?.changes.get(key) ?? (trial?.mayBeSet.has(key) === true ? true : undefined);
    if (tried === true) return '';
    return (tried === false ? undefined : this.get(key)) ?? ENTITIES.get(key) ?? builtInCharacterAttribute(name);
  }

  /** Carries out a `{set:}`, or tries it, and says whether it is to take an attribute away, be it a locked one. */
  private setInText(written: string, value: string, trial?: Trial): boolean {
    const { name, isUnset } = readKeptName(written);
    if (!isUnset || this.has(name)) this.noteChange(name);
    if (trial === undefined) this.store(written, value);
    else if (!this.locked.has(name)) trial.changes.set(name, !isUnset);
    return isUnset;
  }

  private noteChange(name: string): void {
    if (!this.locked.has(name)) this.changedInText.set(name, '');
  }

  private get missingPolicy(): MissingPolicy {
    const policy = this.get('attribute-missing');
    return policy === 'drop' || policy === 'drop-line' ? policy : 'keep';
  }

  /**
   * A value as Asciidoctor keeps it: with entities and without references, or as its `pass:[]` says. The steps that make
   * markup of it, as those of `pass:q[*a*]`, are not carried out: which attributes there are does not depend on them.
   */
  private valueOf(value: string): string {
    const passed = value.endsWith(']') ? PASSED_VALUE.exec(value) : null;
    if (passed === null) return this.substitute(withEntities(value));
    const inner = value.slice(passed[0].length, -1);
    const substitutions = resolveSubstitutions(passed[1], [], 'inline');
    const escaped = substitutions.includes('specialcharacters') ? withEntities(inner) : inner;
    return substitutions.includes('attributes') ? this.substitute(escaped) : escaped;
  }

  /** The level offset an entry leads to. One without a number, on which Asciidoctor.js never ends, adds nothing. */
  private offsetAfter(value: string): string {
    if (value.startsWith('+')) return String(this.levelOffset + wholeNumber(value.slice(1)));
    return value.startsWith('-') ? String(this.levelOffset - wholeNumber(value.slice(1))) : value;
  }

  /** Counts on, or starts a counter (`Document.counter`), or only tries it. */
  private count(name: string, seed: string | undefined, trial?: Trial): string {
    this.noteChange(name);
    if (trial !== undefined) {
      trial.changes.set(name, true);
      return '';
    }
    if (this.counters !== null) return this.counters.countInCell(name, seed);
    const isLocked = this.locked.has(name) || this.answerTo(name) !== undefined;
    const current = this.lockedCounts.get(name) ?? this.get(name);
    const next = current ? nextCount(current) : (seed ?? '1');
    (isLocked ? this.lockedCounts : this.values).set(name, next);
    return next;
  }

  /** Counts for a cell, which comes before all that the body sets. */
  private countInCell(name: string, seed: string | undefined): string {
    if (this.counters !== null) return this.counters.countInCell(name, seed);
    if (this.body === null || this.locked.has(name)) return this.count(name, seed);
    const { cells, set } = this.body;
    if (!set.has(name)) this.count(name, seed);
    const current = cells.get(name);
    const next = current ? nextCount(current) : (seed ?? '1');
    cells.set(name, next);
    return next;
  }

  /**
   * Counts a footnote, or finds the one that has its id already (`Substitutors.subMacros`).
   *
   * @param id - The id, or undefined for one without.
   * @param hasText - Whether it says anything. One that does not only names another.
   * @returns Its number, or undefined where it names none.
   */
  footnote(id: string | undefined, hasText: boolean): string | undefined {
    const known = id === undefined ? undefined : this.footnotes.get(id);
    if (known !== undefined || !hasText) return known;
    const number = this.count('footnote-number', undefined);
    if (id !== undefined) this.footnotes.set(id, number);
    return number;
  }

  private setDoctype(doctype: string): void {
    if (doctype === '' || doctype === this.currentDoctype) return;
    changeDoctype(this.values, this.currentDoctype, doctype);
    this.currentDoctype = doctype;
  }
}
