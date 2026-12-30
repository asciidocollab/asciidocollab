import type { ProjectSymbol, Reference, TextRange } from '../types';
import { ANCHOR_RE, INLINE_SET_RE } from '../extraction/grammar';
import type { PlacesLeft } from './asked-places';
import { DocumentNames, namesOfHeadings, type NamedHeading } from './heading-names';
import { anchorsWritten, idsByAttribute, inlineIdsOf, leadsToFile, referencesWritten } from './inline-ids';
import type { Reading, ReadOptions } from './read-options';
import { listsByKey } from './sorted';
import { linesOf, type SourceLine } from './source-line';
import { inOneGo, Pace } from './steps';
import type { AnchorEvent, DocumentStructure, LineKind, MarkupText, Place } from './structure';

/** A cross reference, and the line it stands on. */
export interface Link extends Reference {
  /** The number of the line, or of the first one of an attribute entry. */
  readonly line: number;
  /** What the attributes in its line stand for, where it was read as text. */
  readonly values?: ReadonlyMap<string, string>;
}

/** What one reading of a document has on its page. */
export interface IdsOfReading {
  /** Every id a cross reference can lead to. */
  readonly names: ReadonlySet<string>;
  /** The titles with an id, which a cross reference can name as well. */
  readonly titles: ReadonlySet<string>;
  /** The titles and anchors that have some of the names, with their places. An anchor whose id an attribute makes is not among them. */
  readonly symbols: readonly ProjectSymbol[];
  /** The same by the file they stand in. */
  readonly symbolsByFile: ReadonlyMap<string, readonly ProjectSymbol[]>;
  /** The cross references in all its files. */
  readonly links: readonly Link[];
}

/** Where the text of a line is not read for a `{set:}`, unless a step of its own does. */
const UNREAD_TEXT: ReadonlySet<LineKind | undefined> = new Set(['verbatim', 'comment', 'skipped', 'unread', undefined]);

/** The marker in front of a title. */
const MARKER = /[=#]{1,6}[ \t]+$/;

/** The whole of an anchor whose id stands at a place: as the pattern finds it, or the list of attributes that gives it. */
function wholeAnchor(content: string, { from, to }: TextRange): TextRange {
  let start = from;
  // A search backwards for a character that the text does not have would go through all of it.
  while (start > 0 && content[start - 1] !== '\n' && content[start - 1] !== '\r') start--;
  const line = content.slice(start, from + content.slice(from).search(/[\r\n]|$/)).trimEnd();
  for (const match of line.matchAll(ANCHOR_RE)) {
    const anchor = { from: start + match.index, to: start + match.index + match[0].length };
    if (anchor.from <= from && to <= anchor.to) return anchor;
  }
  return { from: Math.max(start, content.lastIndexOf('[', from)), to: start + line.length };
}

/** The texts of the files of a document. */
export class FileTexts {
  private readonly lines = new Map<string, readonly SourceLine[]>();

  /**
   * Starts to look into them.
   *
   * @param all - The text of every file that is read, by its name. More can come later.
   */
  constructor(readonly all: ReadonlyMap<string, string>) {}

  /** The text of a file, empty for one that was not read. */
  of(file: string): string {
    return this.all.get(file) ?? '';
  }

  /** The lines of a file with a `{set:}` in them. */
  linesThatSet(file: string): readonly SourceLine[] {
    const content = this.of(file);
    if (!content.includes('{set:')) return [];
    const lines = this.lines.get(file) ?? linesOf(content, file).filter(({ text }) => text.includes('{set:'));
    this.lines.set(file, lines);
    return lines;
  }
}

/** Whether the page has notes at its end, which have an id. */
export const hasFootnotes = ({ attributes, markup }: Pick<DocumentStructure, 'attributes' | 'markup'>): boolean =>
  !attributes.has('nofootnotes') && markup.some(({ lines, isShown, substitutions }) => isShown && substitutions.includes('macros') && lines.some(({ text }) => /(?<!\\)footnote(?:ref)?:/.test(text)));

/**
 * What somebody wants to know of one id and its cross references. Another id is another question: a title that has the
 * one in this setting can have the other in the next.
 */
export interface IdQuestion {
  /**
   * Whether an id is the one that is looked for.
   *
   * @param id - That of a title or anchor.
   */
  readonly isAsked: (id: string) => boolean;
  /**
   * Whether a cross reference is one of them.
   *
   * @param target - What it is written with.
   */
  readonly isAskedLink: (target: string) => boolean;
  /** Where it can be written and no reading had it so far. */
  readonly left: PlacesLeft;
  /** The titles that can have the id and had it in no reading so far. */
  readonly titles: PlacesLeft;
}

/** Collects the ids and cross references of readings of one document. */
export class IdCollector {
  /** Ids no rename can change: those of images and links, and those above a block that an attribute makes. */
  readonly otherIds = new Set<string>();
  private readonly symbols = new Map<string, ProjectSymbol>();
  private readonly links = new Map<string, Link>();
  /** Whether one of the readings so far is in the compatibility mode. */
  private isCompatible = false;
  private readonly pace = new Pace();

  /**
   * Starts without any.
   *
   * @param texts - Those of all files that are read.
   * @param isOnPage - Whether only what is on the page counts. A rename takes the rest along, as an author could show it.
   * @param file - The only file whose titles, anchors and cross references are wanted; null for those of all files.
   * @param questions - Which ones somebody asks for; null for all.
   */
  constructor(private readonly texts: FileTexts, private readonly isOnPage: boolean, private readonly file: string | null = null, private readonly questions: readonly IdQuestion[] | null = null) {}

  /** The titles and anchors, by the places they stand at. */
  get foundSymbols(): readonly ProjectSymbol[] {
    return [...this.symbols.values()];
  }

  /** The cross references. */
  get foundLinks(): readonly Link[] {
    return [...this.links.values()];
  }

  /**
   * Adds what a reading has, with a pause where there is much of it.
   *
   * @param reading - One of the document.
   */
  *takeInSteps(reading: Reading): Generator<void, void> {
    yield* this.addHeadings(reading);
    yield* this.takeWrittenInSteps(reading);
  }

  /**
   * Adds the anchors and cross references that are written in a reading or in a part of one.
   *
   * @param reading - One of the document.
   */
  takeWritten(reading: Omit<Reading, 'answers'>): void {
    inOneGo(this.takeWrittenInSteps(reading));
  }

  private *takeWrittenInSteps(reading: Omit<Reading, 'answers'>): Generator<void, void> {
    this.isCompatible ||= reading.attributes.has('compat-mode');
    for (const event of reading.events) {
      if (this.isDueFor()) yield;
      if (event.type === 'anchor' && this.isWanted(event.place)) this.addAnchorAbove(event);
      // The value of an entry is read where the attribute is used, be it as text or as a line of attributes.
      if (event.type === 'entry' && event.value !== null && this.isWanted(event.place)) this.addWritten(event.place, event.place.from, this.texts.of(event.place.file).slice(event.place.from, event.end.to));
    }
    yield* this.addSetValues(reading);
    for (const text of reading.markup) {
      if (this.isDueFor(text.lines.length)) yield;
      if (text.lines.some(({ place }) => this.isWanted(place))) this.addInline(text, reading);
    }
  }

  /** Counts what is looked at next, and says whether it is time for a pause before that. */
  private isDueFor(lines = 1): boolean {
    this.pace.count(lines);
    return this.pace.isDue();
  }

  private isWanted({ file }: Pick<Place, 'file'>): boolean {
    return this.file === null || file === this.file;
  }

  private addInline(text: MarkupText, reading: Pick<Reading, 'attributes' | 'lines'>): void {
    for (const { kind, name, place, isMade, isListed, values } of inlineIdsOf(text, reading)) {
      if (!this.isWanted(place)) continue;
      // What the page does not show leads nobody astray. A rename takes it along all the same.
      if (kind === 'xref') {
        if (text.isShown || !this.isOnPage) this.addLink(place, name, place, values);
      } else if (isListed && text.isShown) this.otherIds.add(name);
      else if (!isListed && text.isShown && (isMade || !this.isOnPage)) this.addSymbol('anchor', name, place.file, place);
    }
  }

  /**
   * Adds a cross reference.
   *
   * @param target - The id it names.
   * @param where - The file and line.
   * @param range - All of it.
   * @param values - What the attributes in its line stand for.
   */
  addLink({ file, line }: Pick<Place, 'file' | 'line'>, target: string, { from, to }: TextRange, values?: ReadonlyMap<string, string>): void {
    // Another anchor can stand in its text.
    for (const { left } of this.questions ?? []) left.note(file, this.nameIn(file, { from, to }, target));
    if (this.questions?.some(({ isAskedLink }) => isAskedLink(target)) === false) return;
    const isToFile = !this.isCompatible && leadsToFile(target, this.texts.of(file).startsWith('xref:', from));
    this.links.set(`${from} ${file}`, { kind: 'xref', target, fileId: file, range: { from, to }, line, ...(values && { values }), ...(isToFile && { leadsToFile: true }) });
  }

  private addSymbol(kind: 'section' | 'anchor', name: string, fileId: string, { from, to }: TextRange, nameRange?: TextRange): void {
    // In another setting a title can have another id, and so can an anchor with an attribute in it.
    const isFixed = kind === 'anchor' && !this.texts.of(fileId).slice(from, to).includes('{');
    for (const { isAsked, left, titles } of this.questions ?? []) {
      if (isAsked(name) || isFixed) (kind === 'anchor' ? left : titles).note(fileId, kind === 'anchor' ? this.nameIn(fileId, { from, to }, name) : { from, to });
    }
    if (this.questions?.some(({ isAsked }) => isAsked(name)) === false) return;
    const key = `${kind} ${from} ${name}\n${fileId}`;
    if (!this.symbols.has(key)) this.symbols.set(key, { kind, name, fileId, range: { from, to }, ...(nameRange && { nameRange }) });
  }

  /** The start of a link or anchor up to the end of its name, or all of it where an attribute makes that. */
  private nameIn(file: string, { from, to }: TextRange, name: string): TextRange {
    const at = this.texts.of(file).slice(from, to).indexOf(name);
    return { from, to: at === -1 ? to : from + at + name.length };
  }

  private *addHeadings(reading: Reading): Generator<void, void> {
    const filesOfAnchors = new Map<string, Set<string>>();
    for (const event of reading.events) {
      if (this.isDueFor()) yield;
      if (event.type === 'anchor') filesOfAnchors.set(event.id, (filesOfAnchors.get(event.id) ?? new Set()).add(event.place.file));
    }
    for (const { heading, names } of namesOfHeadings(reading)) {
      if (this.isDueFor()) yield;
      if (!this.isWanted(heading.place) || (this.isOnPage && !heading.isTarget)) continue;
      // The last line of another file can name the first title of this one. The id is that anchor's, and goes with its name.
      if (heading.id !== null && filesOfAnchors.get(heading.id)?.has(heading.place.file) === false) continue;
      const { file, from, to } = heading.place;
      const marker = heading.isUnderlined ? undefined : MARKER.exec(this.texts.of(file).slice(Math.max(0, from - 100), from));
      for (const name of names) this.addSymbol('section', name, file, { from: from - (marker?.[0].length ?? 0), to });
    }
  }

  private addAnchorAbove({ id, place, isTarget }: AnchorEvent): void {
    if (id === '' || (this.isOnPage && !isTarget)) return;
    const content = this.texts.of(place.file);
    const nameRange = { from: place.from, to: place.to };
    if (content.slice(place.from, place.to) === id) this.addSymbol('anchor', id, place.file, wholeAnchor(content, nameRange), nameRange);
    else this.otherIds.add(id);
  }

  /** Adds what looks like an anchor or a cross reference in a text that is put somewhere else. */
  private addWritten(place: Pick<Place, 'file' | 'line'>, start: number, text: string): void {
    const rangeOf = ({ index, text: written }: { readonly index: number; readonly text: string }): TextRange => ({ from: start + index, to: start + index + written.length });
    for (const link of referencesWritten(text)) this.addLink(place, link.name, rangeOf(link));
    for (const anchor of anchorsWritten(text)) this.addSymbol('anchor', anchor.name, place.file, rangeOf(anchor));
  }

  /** The lines in which references to attributes are replaced. */
  private *placesReplacedIn(markup: readonly MarkupText[]): Generator<void, Set<string>> {
    const places = new Set<string>();
    for (const { lines, substitutions } of markup) {
      if (this.isDueFor(lines.length)) yield;
      if (substitutions.includes('attributes')) for (const { place } of lines) if (this.isWanted(place)) places.add(`${place.line} ${place.file}`);
    }
    return places;
  }

  /** The value a text sets counts, whatever is done to that text itself. */
  private *addSetValues({ lines, markup }: Pick<Reading, 'lines' | 'markup'>): Generator<void, void> {
    let replaced: Set<string> | null = null;
    for (const [file, kinds] of lines) {
      const written = this.isWanted({ file }) ? this.texts.linesThatSet(file) : [];
      if (written.length === 0) continue;
      replaced ??= yield* this.placesReplacedIn(markup);
      for (const { text, number, from } of written) {
        if (this.isDueFor()) yield;
        const kind = kinds.at(number - 1);
        if (!replaced.has(`${number} ${file}`) && (UNREAD_TEXT.has(kind) || (this.isOnPage && (kind === 'passthrough' || kind === 'text')))) continue;
        for (const match of text.matchAll(INLINE_SET_RE)) this.addWritten({ file, line: number }, from + match.index, match[0]);
      }
    }
  }
}

/** The ids of parts of the page itself (`convert_preamble`, `convert_toc`, `convert_embedded`). */
const idsOfPage = (reading: Reading): string[] => [...(reading.hasPreamble ? ['preamble'] : []), ...(reading.hasContents ? ['toc', 'toctitle'] : []), ...(hasFootnotes(reading) ? ['footnotes'] : [])];

/** The titles that can be named by their text (`Document.resolveId`). */
export const titlesOf = (headings: readonly NamedHeading[]): Set<string> => new Set(headings.flatMap(({ heading, names, isFirst }) => (heading.isTarget && isFirst && names.length > 0 ? [heading.reference ?? heading.namedTitle] : [])));

/**
 * Finds what one reading of a document names and links to.
 *
 * @param reading - One of the document.
 * @param texts - Those of all files in it.
 * @param start - How it was read: a chapter has no page of its own.
 * @returns What stands in all its files, with a pause where there is much of it.
 */
export function* idsOfReadingInSteps(reading: Reading, texts: FileTexts, start: ReadOptions['start'] = 'document'): Generator<void, IdsOfReading> {
  const collector = new IdCollector(texts, true);
  yield* collector.takeInSteps(reading);
  const symbols = collector.foundSymbols;
  const all = new DocumentNames([reading]);
  return { names: new Set([...(start === 'chapter' ? [] : idsOfPage(reading)), ...idsByAttribute(reading), ...collector.otherIds, ...symbols.map(({ name }) => name)]), symbols, symbolsByFile: listsByKey(symbols.map((symbol) => [symbol.fileId, symbol] as const)), titles: new Set([...titlesOf(all.headings), ...all.referencesByPart.flat()]), links: collector.foundLinks };
}
