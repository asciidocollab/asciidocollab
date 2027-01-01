import { hasContents, joinDocument, type DocumentPart } from './document-parts';
import type { NamedHeading } from './heading-names';
import { hasFootnotes, IdCollector, titlesOf, type FileTexts } from './ids-of-reading';
import { idsToFill, idsWithValues } from './inline-ids';
import type { JudgedDocument } from './own-readings';
import type { ReadOptions } from './read-options';
import type { SharedPieces } from './reading-way';
import type { SettingReading } from './setting-reading';
import { firstThat, numbersByName, type NumbersByName } from './sorted';
import type { DocumentStructure } from './structure';

/** What a cross reference finds on a page. */
export interface NamesOnPage {
  /**
   * Looks for an id.
   *
   * @param id - Without the path of a file.
   * @returns Whether something has it.
   */
  has(id: string): boolean;
  /**
   * Looks for a title that has an id.
   *
   * @param text - What it is shown as.
   * @returns Whether there is one.
   */
  hasTitle(text: string): boolean;
}

/** The ids the render gives to parts of the page itself. */
const PREAMBLE = 'preamble';
const CONTENTS: ReadonlySet<string> = new Set(['toc', 'toctitle']);

const namesOf = (headings: readonly NamedHeading[]): string[] => headings.flatMap(({ heading, names }) => (heading.isTarget ? names : []));

/** Whether one of some pieces, which are in order, has a name. */
function isAmong(index: NumbersByName, name: string, pieces: readonly SharedPieces[]): boolean {
  return (index.get(name) ?? []).some((number) => {
    const piece = pieces.at(firstThat(pieces, ({ to }) => to > number));
    return piece !== undefined && piece.from <= number;
  });
}

/** Finds the names in the readings of one document, and looks at what they have in common only once. */
export class NamesInSettings {
  private readonly found = new WeakMap<DocumentPart, ReadonlySet<string>>();
  private written: NumbersByName | null = null;
  private headings: NumbersByName | null = null;
  private toFill: ReadonlySet<string> | null = null;
  private titles: NumbersByName | null = null;

  /**
   * Looks at nothing yet.
   *
   * @param judged - The document.
   * @param texts - Those of its files.
   * @param start - How it was read: a chapter has no page of its own.
   */
  constructor(private readonly judged: JudgedDocument, private readonly texts: FileTexts, private readonly start: ReadOptions['start']) {}

  /** The ids that are written in a part, and those of the page that depend on nothing else. */
  private idsIn(part: DocumentPart): ReadonlySet<string> {
    const known = this.found.get(part);
    if (known !== undefined) return known;
    const { attributes, shownAttributes } = this.judged.reading;
    const structure = joinDocument(this.judged.read.text.file, null, [part], { attributes, shownAttributes, isLimited: false });
    const collector = new IdCollector(this.texts, true);
    collector.takeWritten(structure);
    const ids = new Set([...collector.otherIds, ...collector.foundSymbols.map(({ name }) => name)]);
    if (this.start !== 'chapter' && hasFootnotes(structure)) ids.add('footnotes');
    this.found.set(part, ids);
    return ids;
  }

  /**
   * Finds the names in a reading.
   *
   * @param setting - One of the document.
   * @returns Those in what was read so far.
   */
  in(setting: SettingReading): NamesOnPage {
    const { judged } = this;
    const { parts, names, reading: document } = judged;
    this.written ??= numbersByName(parts.map((part) => this.idsIn(part)));
    this.headings ??= numbersByName(names.byPart.map((headings) => namesOf(headings)));
    this.toFill ??= new Set(document.markup.flatMap((text) => idsToFill(text)));
    this.titles ??= numbersByName(names.byPart.map((headings, part) => new Set([...titlesOf(headings), ...names.referencesByPart[part]])));
    const { written, headings, toFill, titles } = this;
    const steps = setting.steps.map(({ piece }) => piece.found);
    const pieces = setting.way.filter((one): one is SharedPieces => 'from' in one);
    const { own, renamed, shared: soFar, references } = names.headingsIn(setting, parts);
    const shared = [...soFar];
    const ids = new Set([...namesOf(own), ...namesOf(renamed), ...steps.flatMap((part) => [...this.idsIn(part)])]);
    const openIds = new Set([...toFill, ...steps.flatMap(({ markup }) => markup.flatMap((text) => idsToFill(text)))]);
    if (openIds.size > 0) {
      const { shownAttributes } = setting.attributesBehind(setting.steps.at(-1));
      for (const id of idsWithValues(openIds, { events: [...document.events, ...steps.flatMap(({ events }) => events)], shownAttributes })) ids.add(id);
    }
    const ownTitles = new Set([...titlesOf([...own, ...renamed]), ...references]);
    return {
      has: (id) => ids.has(id) || isAmong(written, id, pieces) || isAmong(headings, id, shared) || this.isOfPage(id, setting),
      hasTitle: (text) => ownTitles.has(text) || isAmong(titles, text, shared),
    };
  }

  private isOfPage(id: string, { way }: SettingReading): boolean {
    if (this.start === 'chapter' || (id !== PREAMBLE && !CONTENTS.has(id))) return false;
    const parts = way.flatMap((one) => ('piece' in one ? [one.piece.found] : this.judged.parts.slice(one.from, one.to)));
    return id === PREAMBLE ? parts.some(({ hasPreamble }) => hasPreamble) : hasContents(parts);
  }
}

/** The files a reading includes as a whole. */
export const filesIncluded = (events: DocumentStructure['events']): string[] =>
  events.flatMap((event) => (event.type === 'include' && event.file !== null && !event.isPartial ? [event.file] : []));
