import { builtInCharacterAttribute, MAX_VALUE_LENGTH } from '../attribute-substitution';
import { takenByMacros } from './anchor-labels';
import { MAX_INCLUDE_DEPTH } from './include-selection';
import type { NoteUse, UseTaker, ValuesInPdf, WrittenUse } from './attribute-uses';
import { AttributeValues, type ValueLayer } from './attribute-values';
import { isComparison, type ConditionAnswers } from './conditions';
import { changeBackend, changeDoctype, DEFAULT_DOCTYPE, defaultsBeside, MAN_PAGE } from './output-attributes';
import { passthroughsIn, rangeAt } from './passthroughs';
import { listsOfQuotes, MAX_QUOTED_LENGTH, tagsOf, withQuotes } from './quotes';
import type { SourceLine } from './source-line';
import type { Range } from './stretches';
import { inOneGo, type Pace } from './steps';
import { NORMAL_SUBSTITUTIONS, resolveSubstitutions, type Substitution } from './substitutions';

/** What to do with a reference to an attribute nobody has set, as the attribute `attribute-missing` says it. */
type MissingPolicy = 'keep' | 'drop' | 'drop-line';

/** Says which part of a text a character is in, by any number, or null for one that stays as it is. */
type PartFinder = (at: number) => number | null;

/** Finds the part among some stretches of a text. */
const partIn = (ranges: readonly Range[]): PartFinder => (at) => {
  const part = rangeAt(ranges, at);
  return part === -1 ? null : part;
};

/** How the references in a line are replaced. */
interface Replacing {
  readonly partAt?: PartFinder;
  /**
   * Takes each use in the line.
   *
   * @param use - The next one.
   */
  readonly note?: (use: WrittenUse) => void;
}

/**
 * Takes a use in a text.
 *
 * @param use - The next one.
 * @param line - Where it is.
 * @param start - Where the line starts in the text.
 */
type NoteInText = (use: WrittenUse, line: SourceLine, start: number) => void;

interface ReplacingInLines {
  readonly note?: NoteInText;
  readonly atImages?: UseTaker['atImages'];
  /** Counts the lines, for a pause where there are many. */
  readonly pace?: Pace;
}

/** What holds at a place of a document, for each of those who ask for attributes there. */
export interface FileViews {
  /** What conditions, the targets of includes and block macros, attribute lists, entries and titles find. */
  readonly parser: ReadonlyMap<string, string>;
  /** What text finds when the page is written. */
  readonly text: ReadonlyMap<string, string>;
  /** What the text of list items, terms and plain cells finds, which Asciidoctor.js replaces ahead of all other text. */
  readonly early: ReadonlyMap<string, string>;
}

/** What the text of a document starts with, where the lines above it are not read. */
export type TextStart = Pick<FileViews, 'text' | 'early'>;
/** By name, what some attributes are when others are not looked at; null for one that is unset. */
type Changes = ReadonlyMap<string, string | null>;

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
export const isSameAhead = (one: ValuesAhead | null, other: ValuesAhead | null): boolean =>
  one === other || (one !== null && other !== null && isSameChange(one.forTitles, other.forTitles) && isSameChange(one.forText, other.forText) && isSameChange(one.forItems, other.forItems));

/** What the text below a header starts with, and what comes before it although it stands further down. */
interface TextBody {
  /** The attributes at the end of the header. */
  readonly start: AttributeValues;
  /** The same with what cells have counted since. */
  readonly cells: AttributeValues;
  /** The names the body has set, each with whether a late title did. */
  readonly set: AttributeValues;
  /**
   * By name, what late titles do. `=v` sets it to `v`. `3=1` counts on three times from what is there by then, and starts
   * with `1` where nothing is. An empty text unsets it.
   */
  readonly titles: AttributeValues;
  /** Whether the text has started with what cells and late titles leave, so that nothing of it counts again. */
  readonly isAhead: boolean;
  /** Whether a late title has changed something at its own place, for want of knowing it before. */
  hasChanged: boolean;
  /**
   * What the PDF has instead, as `=` and the value or nothing where it has none. Asciidoctor in Ruby carries out cells and
   * titles at their own place, so that this holds what comes ahead of the text until the text comes to it.
   */
  readonly inPdf: AttributeValues;
}

/** What is left of an attribute behind the late titles, or null for nothing. */
function behindTitles(noted: string, before: string | undefined): string | null {
  if (noted === '') return null;
  const at = noted.indexOf('=');
  const given = noted.slice(at + 1);
  let value = before;
  for (let count = Number(noted.slice(0, at)); count > 0; count--) value = value ? nextCount(value) : given;
  return at === 0 ? given : (value ?? given);
}

/** Looks up what is set or unset whatever the document says. */
export type AnswerSource = Pick<ConditionAnswers, 'get'>;

const NOTHING_ANSWERED: AnswerSource = new Map();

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
const SETS = /\{(?:set|counter2?):/;
const NOT_IN_A_NAME = /[^\p{Alphabetic}\p{N}\p{Pc}-]/gu;
const PASSED_VALUE = /^pass:([a-z]+(?:,[a-z-]+)*)?\[/;

/** Whether a text sets or counts something, as it is written. */
export const setsSomething = (text: string): boolean => SETS.test(text);

/** How many titles can wait for a cell to look them up, one of which can be there twice. A document can have very many of them, and no cell. */
const MAX_TITLES_TO_ASK = 101;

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

/**
 * The name under which Asciidoctor keeps an attribute.
 *
 * @param name - The one it is written with, in small letters.
 */
export const currentNameOf = (name: string): string => CURRENT_NAMES.get(name) ?? name;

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

/**
 * Reads the same, with the name Asciidoctor keeps the attribute under.
 *
 * @param written - The name as it is written, with a `!` before or behind it to unset the attribute.
 * @returns What {@link readEntryName} gives, but for an older name the current one.
 */
export function readKeptName(written: string): { readonly name: string; readonly isUnset: boolean } {
  const { name, isUnset } = readEntryName(written);
  return { name: currentNameOf(name), isUnset };
}

/** The name in a `{set:}` or a counter without the `!` that unsets it, which only the first of the two knows. */
const nameIn = (written: string, isSet: boolean): Pick<WrittenUse, 'name'> => ({ name: isSet ? written.replace(/^!|!$/, '') : written });

/** What stands in the `pass:[]` a value is written in, and what is done to it; null for any other value. */
function passedIn(value: string): { readonly inner: string; readonly steps: readonly Substitution[] } | null {
  const passed = value.endsWith(']') ? PASSED_VALUE.exec(value) : null;
  return passed && { inner: value.slice(passed[0].length, -1), steps: resolveSubstitutions(passed[1], [], 'inline') };
}

/**
 * What is done to the value of an entry where the entry stands, as far as that can replace references.
 *
 * @param name - The attribute, in small letters.
 * @param value - Its value as it is written.
 * @returns The steps; none for a level offset that counts on, of which only the number is read.
 */
export function stepsOfValue(name: string, value: string): readonly Substitution[] {
  if (name === 'leveloffset' && /^[+-]/.test(value)) return [];
  return passedIn(value)?.steps.filter((step) => step !== 'macros') ?? ['attributes'];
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
export class DocumentAttributes implements ValuesInPdf {
  /** The counts of locked attributes, which go on although the attributes stay as they are. */
  private lockedCounts = new AttributeValues();
  /** Whether the header of the document goes on. */
  isInHeader = true;
  /** For the attributes the text sees, what it starts with. */
  private body: TextBody | null = null;
  private currentDoctype: string;
  /** What titles with an empty id see, or null in the header. */
  private late: DocumentAttributes | null = null;
  /** Whether a block has the empty id, which only the first one gets. */
  private hasEmptyId = false;
  /** The titles of images with an id that set something, once for each time they are replaced, as long as no AsciiDoc cell has come. */
  private titlesToAsk: readonly string[] = [];
  /** By id, the numbers of the footnotes in titles so far. A cell keeps its own. */
  private footnotes = new AttributeValues();
  /** For the attributes the text sees: those that the text of items and cells, and the titles of images, see in their place. */
  private earlyViews: { readonly inTexts: DocumentAttributes; readonly inTitles: DocumentAttributes } | null = null;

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
   * @param more - What else is known.
   * @param more.answers - What is found in place of some attributes, as if the render had set or unset them for good.
   * @param more.isPart - Whether it goes on in a document whose attributes were given, so that nothing is added.
   * @returns The attributes at the first line.
   */
  static ofDocument(given: ReadonlyMap<string, string>, locked: ReadonlySet<string>, unset: ReadonlySet<string>, { answers = NOTHING_ANSWERED, isPart = false }: { readonly answers?: AnswerSource; readonly isPart?: boolean } = {}): DocumentAttributes {
    const renamed = new Map([...given].map(([name, value]) => [CURRENT_NAMES.get(name) ?? name, value]));
    const isManPage = given.get('backend') === MAN_PAGE;
    if (isManPage) renamed.set('doctype', MAN_PAGE);
    const values = new Map([...(isPart ? [] : [...DEFAULTS, ...defaultsBeside(renamed)]), ...renamed]);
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
    return this.parts.flatMap((values) => values.shared);
  }

  /** All that these keep values in, with what is kept with them. */
  private get parts(): readonly AttributeValues[] {
    const { values, lockedCounts, footnotes, body } = this;
    return [values, lockedCounts, footnotes, ...(body === null ? [] : [body.start, body.cells, body.set, body.titles, body.inPdf]), ...this.otherViews.flatMap((view) => view.parts)];
  }

  /**
   * What the text of list items, terms and plain cells sees. Asciidoctor.js replaces their references ahead of those in
   * all other text (`Document._resolveAllTexts`): the entries above count for them, but of what a text sets and counts
   * only that of other such texts.
   */
  get early(): DocumentAttributes {
    return this.earlyViews?.inTexts ?? this;
  }

  /** What the titles of images see, which are replaced even before those texts, and by themselves. */
  get inImageTitles(): DocumentAttributes {
    return this.earlyViews?.inTitles ?? this;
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
    if (answer !== undefined) return answer === true ? '' : answer || undefined;
    return this.values.get(name);
  }

  /** @inheritdoc */
  getInPdf(name: string): string | undefined {
    const kept = this.body?.inPdf.get(name);
    return kept === undefined ? this.get(name) : (kept === '' ? undefined : kept.slice(1));
  }

  /** Notes what the PDF has, after the page has got its own value. */
  private setInPdf(name: string, value: string | undefined): void {
    if (this.body === null) return;
    if (this.get(name) === value) this.body.inPdf.delete(name);
    else this.body.inPdf.set(name, value === undefined ? '' : `=${value}`);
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
   *
   * @param ahead - What the render carries out before the text, where that is known.
   */
  endHeader(ahead: ValuesAhead | null): void {
    this.isInHeader = false;
    const { values, locked } = this;
    // The body may number its sections or not, whatever the render says, unless that forbids the numbers.
    if (this.counters === null && this.has('sectnums')) this.locked = { has: (name) => name !== 'sectnums' && locked.has(name) };
    const title = this.get('title');
    if (title !== undefined && !this.has('doctitle')) values.set('doctitle', title);
    this.placeContents();
    const icons = this.get('icons');
    if (icons && icons !== 'font' && !this.has('icontype')) {
      values.set('icons', '');
      if (icons !== 'image') values.set('icontype', icons);
    }
    const language = this.get('language');
    if (language !== undefined && this.has('compat-mode')) values.set('source-language', language);
    // What a title in a cell counts is seen neither there nor by the next one.
    this.late = new DocumentAttributes(values.copy(), this.locked, this.counters?.copy() ?? null, this.answers);
    this.late.isInHeader = false;
    this.late.change(ahead?.forTitles);
  }

  private change(changes: Changes = new Map()): void {
    for (const [name, value] of changes) {
      if (value === null) this.values.delete(name);
      else this.values.set(name, value);
    }
  }

  /**
   * What the titles of sections and images with an empty id see. They are replaced after all has been read, when the
   * attributes are those at the end of the header again (`Document.convert`).
   */
  get inLateTitles(): DocumentAttributes {
    return this.late ?? this;
  }

  /**
   * Carries out such a title. What it sets is there from the start of the text on, so that what an entry or a text above
   * has set since then stays.
   *
   * @param title - Its line, from the text on.
   * @param shown - The attributes the text of the document sees.
   * @param isCalled - Whether the render also looks up what the block is called, ahead of the text of items.
   */
  carryOutLate(title: SourceLine, shown: DocumentAttributes, isCalled: boolean): void {
    const take = shown.takeFromTitle();
    this.inLateTitles.carryOut([title], NORMAL_SUBSTITUTIONS, { note: take });
    const { early } = shown;
    if (!isCalled || early.body === null) return;
    const takeEarly = early.takeFromTitle();
    let around = shown;
    while (around.counters !== null) around = around.counters;
    const countAround = around === shown ? null : around.early.takeFromTitle();
    // For the items none of the titles above has been carried out, and of this one the references alone, be they in a
    // passthrough. In a cell the text comes after that too, and what counts there counts for the items around it.
    new DocumentAttributes(early.body.start.copy(), early.locked, early.counters, early.answers).carryOut([title], ['attributes'], { note: (use, line) => {
      takeEarly(use, line);
      if (countAround !== null) (use.kind === 'set' ? take : countAround)(use, line);
    } });
  }

  /** Takes what a late title sets and counts, for the text below it and for what the text starts with. */
  private takeFromTitle(): NoteUse {
    return ({ kind, name: written, value, from, to, isLeftOut }, { text }) => {
      if (isLeftOut) return;
      const { name } = readKeptName(written);
      const { body } = this;
      const seed = kind === 'counter' ? text.slice(from, to - 1).split(':', 3)[2] : undefined;
      // What counts in a cell counts for the document around it, and the text of the cell does not see it.
      if (kind === 'counter' && this.counters !== null) {
        this.counters.countInCell(name, seed);
        return;
      }
      if (kind === 'reference' || body === null || this.locked.has(name)) return;
      const [, times, given] = /^(\d*)=(.*)/su.exec(body.titles.get(name) ?? '0=') ?? [];
      // How far a counter gets is known once all cells have counted.
      if (kind === 'counter' && times) body.titles.set(name, `${Number(times) + 1}=${given || (seed ?? '1')}`);
      else body.titles.set(name, value === undefined ? '' : `=${value}`);
      if (body.set.get(name) === '') return;
      body.set.set(name, 'late');
      if (body.isAhead) {
        this.setInPdf(name, value);
        return;
      }
      body.hasChanged ||= this.values.get(name) !== value;
      this.change(new Map([[name, value ?? null]]));
    };
  }

  /** What cells and late titles leave for the text that comes after them on the page, or null for nothing. */
  get ahead(): ValuesAhead | null {
    const { body, early } = this;
    if (body === null || early.body === null) return null;
    const { start, cells } = body;
    const forTitles = new Map<string, string | null>();
    if (!cells.isSameAs(start)) for (const [name, value] of cells.toMap()) if (start.get(name) !== value) forTitles.set(name, value);
    const behind = (titles: AttributeValues, before: AttributeValues): Changes => {
      const changes = new Map(before === start ? [] : forTitles);
      for (const [name, noted] of titles.toMap()) changes.set(name, behindTitles(noted, before.get(name)));
      return new Map([...changes].filter(([name, value]) => (start.get(name) ?? null) !== value));
    };
    const all = { forTitles, forText: behind(body.titles, cells), forItems: behind(early.body.titles, start) };
    const isNothing = Object.values(all).every(({ size }) => size === 0);
    // Where a text above a late title has changed what the title sets back, its own place is still the wrong one.
    const isLate = !body.titles.isSameAs(new AttributeValues()) && (body.isAhead || body.hasChanged || early.body.hasChanged);
    return isNothing && !isLate ? null : all;
  }

  /**
   * Notes that a block has an id.
   *
   * @param id - The id, which can be empty.
   * @param title - Its title, if the render replaces that only after all has been read.
   * @param times - How often a cell looks up what the block is called.
   * @returns Whether the block gets the id, as far as that is known here: an empty one was not there before.
   */
  takeId(id: string, title: string | null = null, times = 1): boolean {
    if (id === '' && this.hasEmptyId) return false;
    this.hasEmptyId ||= id === '';
    if (title !== null && setsSomething(title) && this.titlesToAsk.length < MAX_TITLES_TO_ASK) this.titlesToAsk = [...this.titlesToAsk, ...Array.from({ length: times }, () => title)];
    return true;
  }

  /**
   * Goes on below an AsciiDoc cell. It has looked up what all blocks with an id so far are called, for which the titles
   * that wait were carried out (`Document._buildReftextsMap`).
   *
   * @param cell - What the cell has left.
   * @returns Whether the next cell finds other attributes than this one has.
   */
  leaveCell({ hasEmptyId }: DocumentAttributes): boolean {
    this.hasEmptyId = hasEmptyId;
    if (this.titlesToAsk.length === 0) return false;
    const before = this.values.copy();
    for (const title of this.titlesToAsk) this.substitute(title);
    this.titlesToAsk = [];
    return !this.values.isSameAs(before);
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
   * @param ahead - What the render carries out before the text, where that is known.
   * @param start - What it starts with instead in a file that is read without the lines above it.
   * @returns The copy, on which nothing done to these has an effect.
   */
  forText(counters: DocumentAttributes | null, ahead: ValuesAhead | null, start: TextStart | null = null): DocumentAttributes {
    const text = this.forBody(start?.text ?? null, counters, ahead !== null);
    const early = this.forBody(start?.early ?? null, counters?.copy() ?? null, ahead !== null);
    text.earlyViews = { inTexts: early, inTitles: early.copy() };
    // Only the text of items and cells still has a `title` of the header.
    text.values.delete('title');
    text.change(ahead?.forText);
    for (const name of ahead?.forText.keys() ?? []) text.setInPdf(name, text.body?.start.get(name));
    early.change(ahead?.forItems);
    return text;
  }

  /** Attributes for the text below the header: these, or others that come in their place. */
  private forBody(given: ReadonlyMap<string, string> | null, counters: DocumentAttributes | null, isAhead: boolean): DocumentAttributes {
    const text = new DocumentAttributes(given === null ? this.values.copy() : new AttributeValues(given), this.locked, counters, this.answers);
    text.isInHeader = false;
    text.body = { start: text.values.copy(), cells: text.values.copy(), set: new AttributeValues(), titles: new AttributeValues(), isAhead, hasChanged: false, inPdf: new AttributeValues() };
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
    copy.late = this.late && this.late.copy(answers);
    copy.hasEmptyId = this.hasEmptyId;
    copy.titlesToAsk = this.titlesToAsk;
    copy.footnotes = this.footnotes.copy();
    copy.body = this.body && { ...this.body, cells: this.body.cells.copy(), set: this.body.set.copy(), titles: this.body.titles.copy(), inPdf: this.body.inPdf.copy() };
    copy.earlyViews = this.earlyViews && { inTexts: this.earlyViews.inTexts.copy(answers), inTitles: this.earlyViews.inTitles.copy(answers) };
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
    const { parts } = other;
    return this.maybeSameAs(other) && this.parts.every((part, index) => part.isSameAs(parts[index]));
  }

  /**
   * Tells most of those apart that are not the same, without going through their values.
   *
   * @param other - The attributes of a document.
   * @returns False only where something differs.
   */
  maybeSameAs(other: DocumentAttributes): boolean {
    const { parts } = other;
    return this.isSameApartFromValues(other) && this.parts.length === parts.length && this.parts.every((part, index) => part.maybeSameAs(parts[index]));
  }

  private isSameApartFromValues(other: DocumentAttributes): boolean {
    const { body, otherViews } = other;
    return this.currentDoctype === other.currentDoctype && this.isLocked('sectnums') === other.isLocked('sectnums') && this.hasEmptyId === other.hasEmptyId
      && this.titlesToAsk.join('\n') === other.titlesToAsk.join('\n') && this.body?.isAhead === body?.isAhead && this.body?.hasChanged === body?.hasChanged
      && this.otherViews.length === otherViews.length && this.otherViews.every((view, index) => view.isSameApartFromValues(otherViews[index]));
  }

  /** What else is kept with these: for the parser what late titles see, for the text what is replaced early. */
  private get otherViews(): readonly DocumentAttributes[] {
    return [...(this.late === null ? [] : [this.late]), ...(this.earlyViews === null ? [] : [this.earlyViews.inTexts, this.earlyViews.inTitles])];
  }

  /** The attributes an AsciiDoc cell of a table starts with: those of the document, nearly all of them locked. */
  forCell(): DocumentAttributes {
    const { locked } = this;
    // The first cell takes an empty title away from the document around it.
    if (this.get('doctitle') === '') this.values.delete('doctitle');
    const around = this.values.copy();
    const values = this.values.copyWithoutMarks();
    const isCompatible = this.has('compat-mode');
    const isSetAround = (name: string): boolean => (this.answerTo(name) ?? around.has(name)) !== false;
    for (const name of [...FREE_IN_A_CELL, 'doctitle']) if (name !== 'compat-mode' && name !== 'doctype') values.delete(name);
    values.set('toc-placement', 'auto');
    values.set('notitle', '');
    // It may set that mode itself, and starts with what is found around it.
    if (!isCompatible) values.delete('compat-mode');
    else if (!values.has('compat-mode')) values.set('compat-mode', '');
    // A mark at the end of a value says there that it is only a default.
    const isFree = (name: string): boolean => FREE_IN_A_CELL.has(name) || around.get(name)?.endsWith('@') === true;
    const cell = new DocumentAttributes(values, { has: (name) => !isFree(name) && (locked.has(name) || isSetAround(name)) }, this, this.answers);
    cell.setDoctype(DEFAULT_DOCTYPE);
    cell.hasEmptyId = this.hasEmptyId;
    return cell;
  }

  /** Sets what is read from the title, the author and the revision, and not from an entry. */
  setFromHeader(name: string, value: string): void {
    this.values.set(name, value);
  }

  /** Sets or unsets an attribute as an entry further up left it, for the text below that entry. */
  replay({ name, value }: StoredAttribute): void {
    this.earlyViews?.inTexts.replay({ name, value });
    this.earlyViews?.inTitles.replay({ name, value });
    if (name === 'showtitle' && !this.locked.has('notitle')) this.replay({ name: 'notitle', value: value === null ? '' : null });
    this.body?.set.set(name, '');
    this.body?.inPdf.delete(name);
    if (value === null) this.values.delete(name);
    else this.values.set(name, value);
  }

  /**
   * Whether an entry here changes an attribute. Where none does, nobody reads its value.
   *
   * @param name - What to look for, as Asciidoctor keeps it.
   * @returns False for what is locked, and below the header for the compatibility mode.
   */
  takesEntry(name: string): boolean {
    return !this.locked.has(name) && (name !== 'compat-mode' || this.isInHeader);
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
    if (!this.takesEntry(name)) return null;
    this.body?.set.set(name, '');
    this.body?.inPdf.delete(name);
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
   * Carries out every `{set:}` and counter in a text.
   *
   * @param lines - The whole text.
   * @param steps - What is done to it. Passthroughs belong to the step for macros.
   * @param noted - Takes what is used in it.
   * @returns The lines that are shown: without those the render drops, for an unknown reference in them or a `{set:}` that
   *   unsets an attribute.
   */
  carryOut(lines: readonly SourceLine[], steps = NORMAL_SUBSTITUTIONS, noted?: UseTaker): readonly SourceLine[] {
    return inOneGo(this.replaceInLines(lines, steps, { ...noted }));
  }

  /**
   * Does the same with a pause after some thousand lines each.
   *
   * @param lines - The whole text.
   * @param steps - What is done to it.
   * @param pace - Counts the lines.
   * @param noted - Takes what is used in it.
   * @returns What {@link carryOut} gives.
   */
  carryOutInSteps(lines: readonly SourceLine[], steps: readonly Substitution[], pace: Pace, noted: UseTaker): Generator<void, readonly SourceLine[]> {
    return this.replaceInLines(lines, steps, { note: noted.note, atImages: noted.atImages, pace });
  }

  /** Replaces the references in a text, also those in its passthroughs, and gives the lines that are not dropped for it. */
  private *replaceInLines(lines: readonly SourceLine[], steps: readonly Substitution[], options: ReplacingInLines): Generator<void, readonly SourceLine[]> {
    if (lines.every((line) => !line.text.includes('{'))) return lines;
    const text = lines.map((line) => line.text).join('\n');
    const isCompatible = this.has('compat-mode');
    const passthroughs = steps.includes('macros') ? passthroughsIn(text, isCompatible) : { all: [], replaced: [], lists: [], around: text };
    // With the marks of quotes go the lists in front of them, ahead of the text.
    const [quotes, attributes] = [steps.indexOf('quotes'), steps.indexOf('attributes')];
    const quoted = quotes !== -1 && (attributes === -1 || quotes < attributes) ? listsOfQuotes(passthroughs.around, isCompatible) : [];
    const lists = quoted.length === 0 ? passthroughs.lists : [...passthroughs.lists, ...quoted].toSorted(([one], [other]) => one - other);
    const { note } = options;
    // What has no value in such a list stays there, and is looked up again with the text.
    const again = new Set<number>();
    const isKept = attributes !== -1 && this.missingPolicy === 'keep';
    const noteInList: NoteInText = (use, line, start) => {
      const at = start + use.from;
      if (isKept && use.kind === 'reference' && use.value === undefined && rangeAt(quoted, at) !== -1) again.add(at);
      else note?.(use, line, start);
    };
    if (lists.length > 0) yield* this.replaceInEachLine(lines, partIn(lists), { ...options, note: noteInList });
    const areMacrosFirst = steps.includes('macros') && steps.indexOf('macros') < attributes;
    const taken = areMacrosFirst ? takenByMacros(text) : [];
    if (areMacrosFirst) options.atImages?.(this);
    const isApart = (at: number): boolean => rangeAt(passthroughs.all, at) !== -1 || rangeAt(taken, at) !== -1 || (!again.has(at) && rangeAt(lists, at) !== -1);
    const dropped = attributes === -1 ? new Map<SourceLine, readonly [number, number]>() : yield* this.replaceInEachLine(lines, (at) => (isApart(at) ? null : 0), options);
    if (dropped.size > 0 && passthroughs.all.length > 0) dropAllJoined(lines, dropped, (at) => rangeAt(passthroughs.all, at) !== -1);
    if (!areMacrosFirst) options.atImages?.(this);
    // A passthrough goes with the line it starts on.
    const droppedRanges = [...dropped.values()].toSorted(([one], [other]) => one - other);
    const isLeftOut = ([from]: Range): boolean => rangeAt(droppedRanges, from) !== -1;
    const left = passthroughs.replaced.filter((range) => isLeftOut(range));
    if (left.length > 0 && note !== undefined) yield* this.copy().replaceInEachLine(lines, partIn(left), { ...options, note: (use, line, start) => { note({ ...use, isLeftOut: true }, line, start); } });
    // What a passthrough sets comes last, and what is dropped in it leaves the line around it.
    const replaced = passthroughs.replaced.filter((range) => !isLeftOut(range));
    if (replaced.length > 0) yield* this.replaceInEachLine(lines, partIn(replaced), options);
    return dropped.size === 0 ? lines : lines.filter((line) => !dropped.has(line));
  }

  /** Goes over the parts of a text that are asked for, and gives the lines that are dropped, by where they start and end in it. */
  private *replaceInEachLine(lines: readonly SourceLine[], partAt: PartFinder, { note, pace }: ReplacingInLines): Generator<void, Map<SourceLine, readonly [number, number]>> {
    const dropped = new Map<SourceLine, readonly [number, number]>();
    let start = 0;
    for (const line of lines) {
      const from = start;
      start += line.text.length + 1;
      if (!line.text.includes('{')) continue;
      pace?.count();
      if (pace?.isDue() === true) yield;
      let uses = 0;
      const shown = this.replaceReferences(line.text, this.missingPolicy, { partAt: (at) => partAt(from + at), note: note && ((use) => {
        // A line is counted with its first one, and can have very many.
        if (uses++ > 0) pace?.count();
        note(use, line, from);
      }) });
      if (shown === null) dropped.set(line, [from, start]);
    }
    return dropped;
  }

  /** Replaces the references in a line; null where the line is dropped. */
  private replaceReferences(text: string, missing: MissingPolicy, { partAt = () => 0, note }: Replacing = {}): string | null {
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
        const value = this.referenceTo(name);
        if (before !== undefined || behind !== undefined) replace(start, start + whole.length, `{${name}}`);
        else if (value !== undefined) replace(start, start + whole.length, value);
        else if (missing !== 'keep') replace(start, start + whole.length, '');
        if (before !== undefined || behind !== undefined) continue;
        note?.({ kind: 'reference', name, from: open, to: start + whole.length, nameFrom: open + 1, value });
        isDropped ||= value === undefined && missing === 'drop-line';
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
      const isSet = directive[2] === 'set';
      const isUnset = isSet && this.setInText(name, value ?? '');
      isDropped ||= isUnset && (this.get('attribute-undefined') ?? 'drop-line') === 'drop-line';
      const count = isSet ? '' : this.count(name, value);
      note?.({ ...nameIn(name, isSet), kind: isSet ? 'set' : 'counter', from: start, to: close + 1, nameFrom: start + directive[0].length + (isSet && name.startsWith('!') ? 1 : 0), value: isSet ? (isUnset ? undefined : value ?? '') : count });
      replace(start, close + 1, directive[2] === 'counter' ? count : '');
    }
    return isDropped ? null : result + text.slice(copied);
  }

  /** What stands for a reference, or undefined where the attribute is not set. */
  private referenceTo(name: string): string | undefined {
    const key = name.toLowerCase();
    return this.get(key) ?? ENTITIES.get(key) ?? builtInCharacterAttribute(name);
  }

  /** Carries out a `{set:}`, and says whether it is to take an attribute away, be it a locked one. */
  private setInText(written: string, value: string): boolean {
    this.store(written, value);
    return readKeptName(written).isUnset;
  }

  private get missingPolicy(): MissingPolicy {
    const policy = this.get('attribute-missing');
    return policy === 'drop' || policy === 'drop-line' ? policy : 'keep';
  }

  /**
   * The value of an entry (`Document.applyAttributeValueSubs`). Of what `pass:n[]` or `pass:m[]` ask for, characters
   * written with others and macros stay as they are written: which attributes there are does not depend on them. With a
   * passthrough among those, which goes its own way, so do the marks of quotes.
   */
  private valueOf(value: string): string {
    const passed = passedIn(value);
    if (passed === null) return this.substitute(withEntities(value));
    let shown = passed.inner;
    const isCompatible = this.has('compat-mode');
    const hasQuotes = !passed.steps.includes('macros') || passthroughsIn(shown, isCompatible).all.length === 0;
    for (const step of passed.steps) {
      if (step === 'specialcharacters') shown = withEntities(shown);
      else if (step === 'attributes') shown = this.substitute(shown);
      else if (step === 'quotes' && hasQuotes && shown.length <= MAX_QUOTED_LENGTH) shown = withQuotes(shown, isCompatible, (element, list) => tagsOf(element, list && this.substitute(list)));
    }
    return shown;
  }

  /** The level offset an entry leads to. One without a number, on which Asciidoctor.js never ends, adds nothing. */
  private offsetAfter(value: string): string {
    if (value.startsWith('+')) return String(this.levelOffset + wholeNumber(value.slice(1)));
    return value.startsWith('-') ? String(this.levelOffset - wholeNumber(value.slice(1))) : value;
  }

  /** Counts on, or starts a counter (`Document.counter`). */
  private count(name: string, seed: string | undefined): string {
    if (this.counters !== null) return this.counters.countInCell(name, seed);
    const isLocked = this.locked.has(name) || this.answerTo(name) !== undefined;
    const current = this.lockedCounts.get(name) ?? this.get(name);
    const next = current ? nextCount(current) : (seed ?? '1');
    const inPdf = this.getInPdf(name);
    (isLocked ? this.lockedCounts : this.values).set(name, next);
    if (this.body?.inPdf.has(name) === true) this.setInPdf(name, inPdf ? nextCount(inPdf) : (seed ?? '1'));
    return next;
  }

  /** Counts for a cell, which comes before all that the body sets. */
  private countInCell(name: string, seed: string | undefined): string {
    if (this.counters !== null) return this.counters.countInCell(name, seed);
    if (this.body === null || this.locked.has(name)) return this.count(name, seed);
    const { cells, set, isAhead } = this.body;
    const inPdf = this.getInPdf(name);
    if (isAhead && !set.has(name)) this.setInPdf(name, inPdf ? nextCount(inPdf) : (seed ?? '1'));
    else if (!set.has(name)) this.count(name, seed);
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
