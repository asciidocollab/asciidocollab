import type { ProjectSymbol, Reference, TextRange } from '../types';
import { NO_ANSWERS } from './conditions';
import { DocumentReadings } from './document-readings';
import { takeEverySetting, type SettingSource } from './every-setting';
import { canReachMore } from './found-uses';
import { FileTexts, IdCollector, type IdQuestion } from './ids-of-reading';
import { referencesWritten } from './inline-ids';
import { passthroughsIn, rangeAt } from './passthroughs';
import type { Reading, ReadOptions } from './read-options';
import { kindsIn, unsureLines } from './read-structure';
import { linesOf } from './source-line';
import { inOneGo, Pace } from './steps';

/** The ids and cross references of a file, whatever its conditions are set to. */
export interface FileIds {
  /** Its titles and anchors. A title without an id of its own has one for each name some setting gives it. */
  readonly symbols: readonly ProjectSymbol[];
  /** Its cross references. */
  readonly references: readonly Reference[];
}

/** The same of a document, in all its files. */
export interface DocumentIds extends FileIds {
  /** The name of the document. */
  readonly file: string;
  /** The files that the render reads. */
  readonly files: ReadonlySet<string>;
  /** Whether it has a title. */
  readonly hasTitle: boolean;
}

const canDropLines = ({ attributes, events }: Reading): boolean =>
  attributes.get('attribute-missing') === 'drop-line' || events.some((event) => event.type === 'entry' && event.name === 'attribute-missing' && event.value === 'drop-line');

/** What closes a block whose lines are shown as they are. */
const LISTING = /^(?:-{4,}|\.{4,}|~{4,}|`{3,})$/;

/** The lines that are shown as they are only if an include above them, whose text is not known, does not make a paragraph of them. */
function perhapsText(reading: Reading, file: string): Set<number> {
  const listings = reading.blocks.filter(({ opening, terminator }) => opening.file === file && LISTING.test(terminator));
  const isListed = (line: number): boolean => listings.some(({ opening, closing }) => opening.line < line && line < (closing?.line ?? Infinity));
  return new Set(unsureLines(reading, file).filter((line) => kindsIn(reading, file)[line - 1] === 'verbatim' && !isListed(line)));
}

/** The lines of a file that no reading shows, or not for sure. Nothing else is kept of the readings, which can be large. */
class UnreadLines {
  /** Those that no reading so far has shown; null before the first one. */
  private skipped: ReadonlySet<number> | null = null;
  /** Those that a reading may take for text or leave out. */
  private readonly unsure = new Set<number>();
  /** Lines of attributes in a reading that leaves out those with a missing one, until somebody sets that. */
  private readonly dropped = new Set<number>();

  constructor(private readonly file: string) {}

  /** Takes what a reading has of the file. */
  take(reading: Reading): void {
    const kinds = kindsIn(reading, this.file);
    this.skipped = new Set(this.skipped === null ? kinds.flatMap((kind, index) => (kind === 'skipped' ? [index + 1] : [])) : [...this.skipped].filter((line) => kinds[line - 1] === 'skipped'));
    for (const line of perhapsText(reading, this.file)) this.unsure.add(line);
    if (canDropLines(reading)) for (const [index, kind] of kinds.entries()) if (kind === 'attributes') this.dropped.add(index + 1);
  }

  /** Adds what looks like a cross reference in them. */
  *addLinksTo(collector: IdCollector, content: string): Generator<void, void> {
    const { file, unsure, dropped, skipped } = this;
    if (skipped === null || (skipped.size === 0 && unsure.size === 0 && dropped.size === 0)) return;
    const pace = new Pace();
    for (const { text, number, from } of linesOf(content, file)) {
      pace.count();
      if (pace.isDue()) yield;
      const isSkipped = skipped.has(number);
      if (!isSkipped && !unsure.has(number) && !(dropped.has(number) && text.includes('{'))) continue;
      const { all } = passthroughsIn(isSkipped ? '' : text, false);
      for (const { name, index, text: written } of referencesWritten(text)) if (rangeAt(all, index) === -1) collector.addLink({ file, line: number }, name, { from: from + index, to: from + index + written.length });
    }
  }
}

/** Leaves out what overlaps something with the same name, and puts the rest in order. */
function withoutDoubles<Item extends { readonly kind: string; readonly fileId: string; readonly range: TextRange }>(items: readonly Item[], nameOf: (item: Item) => string): Item[] {
  const ends = new Map<string, number>();
  return items.toSorted((one, other) => one.range.from - other.range.from || other.range.to - one.range.to).filter((item) => {
    const key = `${item.kind} ${nameOf(item)}\n${item.fileId}`;
    if (item.range.from < (ends.get(key) ?? 0)) return false;
    ends.set(key, item.range.to);
    return true;
  });
}

const orderedSymbols = (symbols: readonly ProjectSymbol[]): ProjectSymbol[] => withoutDoubles(symbols, ({ name }) => name);

const orderedReferences = (references: readonly Reference[]): Reference[] => withoutDoubles(references, ({ target }) => target);

/**
 * Finds the ids and cross references of a document in every setting of its conditions, so that a rename leaves none with
 * a broken link. Of a document with many conditions that matter to each other only some settings are read, and a name
 * that needs another one is not found. A pause between two steps lets something else run.
 *
 * @param readings - Those of the document. What it needs of them is made.
 * @param questions - Which ones somebody asks for; all without it.
 * @returns What it finds in all files, by their places.
 */
export const readIdsInSteps = (readings: DocumentReadings, questions?: readonly IdQuestion[]): Generator<void, DocumentIds> => readIdsIn(readings, null, questions);

/** Finds those of one file only, or of all. */
function* readIdsIn(readings: DocumentReadings, wanted: string | null, questions?: readonly IdQuestion[]): Generator<void, DocumentIds> {
  const { options: { file, answers = NO_ANSWERS }, texts } = readings;
  const collector = new IdCollector(new FileTexts(texts), false, wanted, questions);
  const unread = new UnreadLines(file);
  let files: ReadonlySet<string> = new Set();
  let hasTitle = false;
  let mayReachMore = true;
  const isMeant = (name: string): boolean => (wanted === null ? mayReachMore || texts.has(name) : name === wanted);
  const isEnough = (): boolean => questions?.every(({ left, titles }) => !left.areIn(isMeant) && !titles.areIn(isMeant)) === true;
  const source: SettingSource = { isEnough, read: (told, near) => readings.readInSteps(told, true, null, near), piecesOf: (reading) => readings.piecesOf(reading) };
  yield* takeEverySetting(source, answers, file, function* (reading, isDocument) {
    if (isDocument) files = new Set(reading.lines.keys());
    yield* collector.takeInSteps(reading);
    hasTitle ||= reading.events.some((event) => event.type === 'heading' && event.role === 'document');
    yield;
    if (questions !== undefined) {
      for (const { left, titles } of questions) for (const places of [left, titles]) places.strikeOut();
      if (isDocument) mayReachMore = canReachMore(reading, texts);
      if (isEnough()) return;
    }
    unread.take(reading);
    yield;
  });
  if (!isEnough()) yield* unread.addLinksTo(collector, texts.get(file) ?? '');
  return {
    file,
    files,
    hasTitle,
    symbols: orderedSymbols(collector.foundSymbols),
    references: orderedReferences(collector.foundLinks.map(({ line: _, values: __, ...reference }) => reference)),
  };
}

/**
 * Finds the same without a pause.
 *
 * @param readings - Those of the document.
 * @returns What {@link readIdsInSteps} finds.
 */
export const readIds = (readings: DocumentReadings): DocumentIds => inOneGo(readIdsInSteps(readings));

const inFile = <Item extends { readonly fileId: string }>(items: readonly Item[], file: string): Item[] => items.filter(({ fileId }) => fileId === file);

/** Whether a line can make the text below it something else to others who read it. */
const hasConditions = (content: string): boolean => /^(?:ifn?def|ifeval)::/m.test(content);

/**
 * Finds the ids and cross references of one file of a project, for a rename. The file is read as the book has it, and by
 * itself as well: a part of a book can be a document of its own.
 *
 * @param content - The text of the file.
 * @param options - What it is read with alone: the attributes, the unset names and the level offset at its top.
 * @param book - What {@link readIds} finds in the document that includes it; null without one.
 * @returns What stands in the file.
 */
export const idsOfFile = (content: string, options: ReadOptions, book: DocumentIds | null): FileIds =>
  inOneGo(idsOfFileInSteps(new DocumentReadings(content, options), () => new DocumentReadings(content, { ...options, start: 'chapter' }), book));

/**
 * Finds the same with a pause between two steps, in which something else may run.
 *
 * @param alone - The readings of the file by itself.
 * @param asChapter - Makes those of the file without a header, which are needed where it has a title of its own.
 * @param book - What is found in the document that includes it; null without one.
 * @param questions - Which ones somebody asks for; all without it.
 * @returns What {@link idsOfFile} gives.
 */
export function* idsOfFileInSteps(alone: DocumentReadings, asChapter: () => DocumentReadings, book: DocumentIds | null, questions?: readonly IdQuestion[]): Generator<void, FileIds> {
  const { file, start } = alone.options;
  const inBook = { symbols: inFile(book?.symbols ?? [], file), references: inFile(book?.references ?? [], file) };
  if (book?.file === file) return inBook;
  const first = yield* readIdsIn(alone, file, questions);
  const own = [first];
  const isAnswered = questions?.every(({ left, titles }) => !left.has(file) && !titles.has(file)) === true;
  // Its title is that of a chapter elsewhere. The book has read it as one, but only with the conditions as they are there.
  if (!isAnswered && first.hasTitle && start !== 'chapter' && (book?.files.has(file) !== true || hasConditions(alone.content))) own.push(yield* readIdsIn(asChapter(), file, questions));
  return {
    symbols: orderedSymbols([...inBook.symbols, ...own.flatMap(({ symbols }) => symbols)]),
    references: orderedReferences([...own.flatMap(({ references }) => references), ...inBook.references]),
  };
}
