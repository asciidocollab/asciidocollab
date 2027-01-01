import { builtInCharacterAttribute, keptValue } from '../attribute-substitution';
import type { NoteUse, UseTaker, ValuesInPdf } from './attribute-uses';
import { AttributeValues, type ValueLayer } from './attribute-values';
import { carriedOut } from './carried-out-text';
import { isComparison, type ConditionAnswers } from './conditions';
import { countAfter, wholeNumber } from './counting';
import { ENTITIES, withEntities } from './entities';
import { readKeptName } from './entry-names';
import { passedIn } from './entry-values';
import { changeBackend, changeDoctype, DEFAULT_DOCTYPE } from './output-attributes';
import { settleHeader } from './header-end';
import { passthroughsIn } from './passthroughs';
import { MAX_QUOTED_LENGTH, tagsOf, withQuotes } from './quotes';
import { replacedReferences, setsSomething, type MissingPolicy, type ReferencedValues } from './replaced-references';
import type { SourceLine } from './source-line';
import { ALWAYS_LOCKED, startingAttributes } from './starting-attributes';
import { inOneGo, type Pace } from './steps';
import { NORMAL_SUBSTITUTIONS, type Substitution } from './substitutions';
import { TextBody, type Changes, type ValuesAhead } from './text-body';

/** What holds at a place of a document, for each of those who ask for attributes there. */
export interface FileViews {
  /** What conditions, the targets of includes and block macros, attribute lists, entries and titles find. */
  readonly parser: ReadonlyMap<string, string>;
  /** What the parser finds for the blocks at the place. In a cell that is a document of its own, its entries count for them. */
  readonly blocks: ReadonlyMap<string, string>;
  /** What text finds when the page is written. */
  readonly text: ReadonlyMap<string, string>;
  /** What the text of list items, terms and plain cells finds, which Asciidoctor.js replaces ahead of all other text. */
  readonly early: ReadonlyMap<string, string>;
}

/** What the text of a document starts with, where the lines above it are not read. */
export type TextStart = Pick<FileViews, 'text' | 'early'>;

/** Looks up what is set or unset whatever the document says. */
export type AnswerSource = Pick<ConditionAnswers, 'get'>;

const NOTHING_ANSWERED: AnswerSource = new Map();

/** An attribute after the document has set or unset it. */
export interface StoredAttribute {
  /** In small letters, as Asciidoctor keeps it. */
  readonly name: string;
  /** Null where it was unset. */
  readonly value: string | null;
}

/** How many titles can wait for a cell to look them up, one of which can be there twice. A document can have very many of them, and no cell. */
const MAX_TITLES_TO_ASK = 101;

/** What an AsciiDoc cell may set although the document around it has (`document.js`, the setup of nested documents). */
const FREE_IN_A_CELL: ReadonlySet<string> = new Set(['compat-mode', 'doctype', 'notitle', 'showtitle', 'toc', 'toc-placement', 'toc-position']);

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
export class DocumentAttributes implements ValuesInPdf, ReferencedValues {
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
   * @param counters - The attributes that keep the counters: for a cell of a table, those of the outermost document around it.
   *   A cell keeps no other, as each copy of it has one of these too.
   * @param answers - What is found in place of some attributes. Entries still set these, but nobody sees it.
   */
  private constructor(
    private readonly values: AttributeValues,
    private locked: Pick<ReadonlySet<string>, 'has'>,
    private readonly counters: DocumentAttributes | null,
    private readonly answers: AnswerSource,
  ) {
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
  static ofDocument(
    given: ReadonlyMap<string, string>,
    locked: ReadonlySet<string>,
    unset: ReadonlySet<string>,
    { answers = NOTHING_ANSWERED, isPart = false }: { readonly answers?: AnswerSource; readonly isPart?: boolean } = {},
  ): DocumentAttributes {
    const start = startingAttributes({ given, locked, unset, isPart });
    return new DocumentAttributes(new AttributeValues(start.values), start.locked, null, answers);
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
    return [values, lockedCounts, footnotes, ...(body?.parts ?? []), ...this.otherViews.flatMap((view) => view.parts)];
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
    const inPdf = this.body?.inPdfOnly(name) ?? null;
    return inPdf === null ? this.get(name) : inPdf.value;
  }

  /** Notes what the PDF has, after the page has got its own value. */
  private setInPdf(name: string, value: string | undefined): void {
    this.body?.setInPdf(name, value, this.get(name));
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
    settleHeader(this, values);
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
    if (isCalled) shown.carryOutForItems(title, take);
  }

  /**
   * Carries out a late title for the text of items as well. For the items none of the titles above has been carried out,
   * and of this one the references alone, be they in a passthrough. In a cell the text comes after that too, and what
   * counts there counts for the items around it.
   */
  private carryOutForItems(title: SourceLine, take: NoteUse): void {
    const { early } = this;
    if (early.body === null) return;
    const takeEarly = early.takeFromTitle();
    const { outermost } = this;
    const countAround = outermost === this ? null : outermost.early.takeFromTitle();
    const atStart = new DocumentAttributes(early.body.start.copy(), early.locked, early.counters, early.answers);
    const note: NoteUse = (use, line) => {
      takeEarly(use, line);
      if (countAround === null) return;
      if (use.kind === 'set') take(use, line);
      else countAround(use, line);
    };
    atStart.carryOut([title], ['attributes'], { note });
  }

  /** The attributes of the document that no other one has around it, which keep all counters. */
  private get outermost(): DocumentAttributes {
    return this.counters ?? this;
  }

  /** Takes what a late title sets and counts, for the text below it and for what the text starts with. */
  private takeFromTitle(): NoteUse {
    return ({ kind, name: written, value, from, to, isLeftOut }, { text }) => {
      if (isLeftOut || kind === 'reference') return;
      const { name } = readKeptName(written);
      if (kind === 'counter') {
        const seed = text.slice(from, to - 1).split(':', 3)[2];
        this.countInTitle(name, seed, value);
      } else if (this.body !== null && !this.locked.has(name) && this.body.noteInTitle(name, value)) {
        this.setInTitle(this.body, name, value);
      }
    };
  }

  private countInTitle(name: string, seed: string | undefined, value: string | undefined): void {
    // What counts in a cell counts for the document around it, and the text of the cell does not see it.
    if (this.counters !== null) this.counters.countInCell(name, seed);
    else if (this.body !== null && !this.locked.has(name) && this.body.noteCountInTitle(name, seed, value)) this.setInTitle(this.body, name, value);
  }

  private setInTitle(body: TextBody, name: string, value: string | undefined): void {
    if (body.isAhead) {
      this.setInPdf(name, value);
      return;
    }
    body.hasChanged ||= this.values.get(name) !== value;
    this.change(new Map([[name, value ?? null]]));
  }

  /** What cells and late titles leave for the text that comes after them on the page, or null for nothing. */
  get ahead(): ValuesAhead | null {
    const { body, early } = this;
    return body === null || early.body === null ? null : body.aheadWith(early.body);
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
    if (title !== null && setsSomething(title) && this.titlesToAsk.length < MAX_TITLES_TO_ASK) {
      this.titlesToAsk = [...this.titlesToAsk, ...Array.from({ length: times }, () => title)];
    }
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

  /**
   * The attributes the text of the document sees, which start from those at the end of the header.
   *
   * @param counters - The attributes that keep its counters: for a cell, those the text around it sees.
   * @param ahead - What the render carries out before the text, where that is known.
   * @param start - What it starts with instead in a file that is read without the lines above it.
   * @returns The copy, on which nothing done to these has an effect.
   */
  forText(counters: DocumentAttributes | null, ahead: ValuesAhead | null, start: TextStart | null = null): DocumentAttributes {
    const text = this.forBody(start?.text ?? null, counters?.outermost ?? null, ahead !== null);
    const early = this.forBody(start?.early ?? null, counters?.outermost.copy() ?? null, ahead !== null);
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
    const values = given === null ? this.values.copy() : new AttributeValues(given);
    const text = new DocumentAttributes(values, this.locked, counters, this.answers);
    text.isInHeader = false;
    text.body = TextBody.below(text.values, isAhead);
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
    copy.body = this.body && this.body.copy();
    copy.earlyViews = this.earlyViews && {
      inTexts: this.earlyViews.inTexts.copy(answers),
      inTitles: this.earlyViews.inTitles.copy(answers),
    };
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
    if (!this.isSameApartFromValues(other)) return false;
    const { parts } = other;
    return this.parts.length === parts.length && this.parts.every((part, index) => part.maybeSameAs(parts[index]));
  }

  private isSameApartFromValues(other: DocumentAttributes): boolean {
    const isSameHere = this.currentDoctype === other.currentDoctype
      && this.isLocked('sectnums') === other.isLocked('sectnums')
      && this.hasEmptyId === other.hasEmptyId
      && this.titlesToAsk.join('\n') === other.titlesToAsk.join('\n')
      && this.body?.isAhead === other.body?.isAhead
      && this.body?.hasChanged === other.body?.hasChanged;
    if (!isSameHere) return false;
    const { otherViews } = other;
    return this.otherViews.length === otherViews.length && this.otherViews.every((view, index) => view.isSameApartFromValues(otherViews[index]));
  }

  /** What else is kept with these: for the parser what late titles see, for the text what is replaced early. */
  private get otherViews(): readonly DocumentAttributes[] {
    const views = this.late === null ? [] : [this.late];
    return this.earlyViews === null ? views : [...views, this.earlyViews.inTexts, this.earlyViews.inTitles];
  }

  /** The attributes an AsciiDoc cell of a table starts with: those of the document, nearly all of them locked. */
  forCell(): DocumentAttributes {
    const { locked } = this;
    // The first cell takes an empty title away from the document around it.
    if (this.get('doctitle') === '') this.values.delete('doctitle');
    const around = this.values.copy();
    const values = this.values.copyWithoutMarks();
    for (const name of [...FREE_IN_A_CELL, 'doctitle']) {
      if (name !== 'compat-mode' && name !== 'doctype') values.delete(name);
    }
    values.set('toc-placement', 'auto');
    values.set('notitle', '');
    // It may set that mode itself, and starts with what is found around it.
    if (!this.has('compat-mode')) values.delete('compat-mode');
    else if (!values.has('compat-mode')) values.set('compat-mode', '');
    const isSetAround = (name: string): boolean => (this.answerTo(name) ?? around.has(name)) !== false;
    // A mark at the end of a value says there that it is only a default.
    const isFree = (name: string): boolean => FREE_IN_A_CELL.has(name) || around.get(name)?.endsWith('@') === true;
    const lockedInCell = { has: (name: string): boolean => !isFree(name) && (locked.has(name) || isSetAround(name)) };
    const cell = new DocumentAttributes(values, lockedInCell, this.outermost, this.answers);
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
    this.body?.noteSet(name);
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
    this.body?.noteSet(name);
    if (isUnset) {
      this.values.delete(name);
      return { name, value: null };
    }
    const entry = name === 'leveloffset' ? this.offsetAfter(value) : value;
    const stored = keptValue(entry, this.valueOf(entry), this.values.characters);
    if (name === 'doctype' && this.isInHeader) this.setDoctype(stored);
    else if (name === 'backend' && this.isInHeader) changeBackend(this.values, stored, this.currentDoctype, this.locked.has('outfilesuffix'));
    else this.values.set(name, stored);
    return { name, value: stored };
  }

  /**
   * Replaces the references to attributes in a text, and carries out each `{set:}` and `{counter:}` in it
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
    let added = 0;
    for (const written of text.split('\n')) {
      const line = replacedReferences(written, this, { missing, added });
      if (line === null) continue;
      lines.push(line);
      added += line.length - written.length;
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
    return inOneGo(carriedOut(this, lines, steps, { ...noted }));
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
  carryOutInSteps(
    lines: readonly SourceLine[],
    steps: readonly Substitution[],
    pace: Pace,
    noted: UseTaker,
  ): Generator<void, readonly SourceLine[]> {
    return carriedOut(this, lines, steps, { note: noted.note, atImages: noted.atImages, pace });
  }

  /** @inheritdoc */
  referenceTo(name: string): string | undefined {
    const key = name.toLowerCase();
    return this.get(key) ?? ENTITIES.get(key) ?? builtInCharacterAttribute(name);
  }

  /** @inheritdoc */
  setInText(written: string, value: string): boolean {
    this.store(written, value);
    return readKeptName(written).isUnset;
  }

  /** What the text does with a reference to an attribute that is not set. */
  get missingPolicy(): MissingPolicy {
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
      else if (step === 'quotes' && hasQuotes && shown.length <= MAX_QUOTED_LENGTH) {
        shown = withQuotes(shown, isCompatible, (element, list) => tagsOf(element, list && this.substitute(list)));
      }
    }
    return shown;
  }

  /** The level offset an entry leads to. One without a number adds nothing. */
  private offsetAfter(value: string): string {
    if (value.startsWith('+')) return String(this.levelOffset + wholeNumber(value.slice(1)));
    return value.startsWith('-') ? String(this.levelOffset - wholeNumber(value.slice(1))) : value;
  }

  /** @inheritdoc */
  count(name: string, seed: string | undefined): string {
    if (this.counters !== null) return this.counters.countInCell(name, seed);
    const isLocked = this.locked.has(name) || this.answerTo(name) !== undefined;
    const next = countAfter(this.lockedCounts.get(name) ?? this.get(name), seed);
    const inPdf = this.body?.inPdfOnly(name) ?? null;
    (isLocked ? this.lockedCounts : this.values).set(name, next);
    if (inPdf !== null) this.setInPdf(name, countAfter(inPdf.value, seed));
    return next;
  }

  /** Counts for a cell, which comes before all that the body sets. */
  private countInCell(name: string, seed: string | undefined): string {
    if (this.body === null || this.locked.has(name)) return this.count(name, seed);
    const { cells, isAhead } = this.body;
    if (!this.body.hasSet(name)) {
      if (isAhead) this.setInPdf(name, countAfter(this.getInPdf(name), seed));
      else this.count(name, seed);
    }
    const next = countAfter(cells.get(name), seed);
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
