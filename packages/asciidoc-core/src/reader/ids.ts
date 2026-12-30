import type { ProjectSymbol, Reference, TextRange } from '../types';
import { NO_ANSWERS } from './conditions';
import { DocumentReadings } from './document-readings';
import { readEverySetting } from './every-setting';
import { FileTexts, IdCollector } from './ids-of-reading';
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

/** Adds what looks like a cross reference in lines that no reading shows, or not for sure. */
function* addUnread(collector: IdCollector, readings: readonly Reading[], file: string, content: string): Generator<void, void> {
  const dropping: Reading[] = [];
  const unsure = new Set<number>();
  for (const reading of readings) {
    if (canDropLines(reading)) dropping.push(reading);
    for (const line of perhapsText(reading, file)) unsure.add(line);
    yield;
  }
  const pace = new Pace();
  for (const { text, number, from } of linesOf(content, file)) {
    pace.count();
    if (pace.isDue()) yield;
    const isSkipped = readings.every((reading) => kindsIn(reading, file)[number - 1] === 'skipped');
    // A line of attributes that names a missing one is left out, until somebody sets that.
    const isDropped = text.includes('{') && dropping.some((reading) => kindsIn(reading, file)[number - 1] === 'attributes');
    if (!isSkipped && !isDropped && !unsure.has(number)) continue;
    const { all } = passthroughsIn(isSkipped ? '' : text, false);
    for (const { name, index, text: written } of referencesWritten(text)) if (rangeAt(all, index) === -1) collector.addLink({ file, line: number }, name, { from: from + index, to: from + index + written.length });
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
 * @returns What it finds in all files, by their places.
 */
export const readIdsInSteps = (readings: DocumentReadings): Generator<void, DocumentIds> => readIdsIn(readings, null);

/** Finds those of one file only, or of all. */
function* readIdsIn(readings: DocumentReadings, wanted: string | null): Generator<void, DocumentIds> {
  const { file } = readings.options;
  const collector = new IdCollector(new FileTexts(readings.texts), false, wanted);
  const all = yield* readEverySetting({ read: (answers, near) => readings.readInSteps(answers, true, null, near), piecesOf: (reading) => readings.piecesOf(reading) }, readings.options.answers ?? NO_ANSWERS, file);
  let hasTitle = false;
  for (const reading of all) {
    yield* collector.takeInSteps(reading);
    hasTitle ||= reading.events.some((event) => event.type === 'heading' && event.role === 'document');
    yield;
  }
  yield* addUnread(collector, all, file, readings.texts.get(file) ?? '');
  return {
    file,
    files: new Set(all[0].lines.keys()),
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
export const idsOfFile = (content: string, options: ReadOptions, book: DocumentIds | null): FileIds => inOneGo(idsOfFileInSteps(content, options, book));

/**
 * Finds the same with a pause between two steps, in which something else may run.
 *
 * @param content - The text of the file.
 * @param options - What it is read with alone.
 * @param book - What is found in the document that includes it; null without one.
 * @returns What {@link idsOfFile} gives.
 */
export function* idsOfFileInSteps(content: string, options: ReadOptions, book: DocumentIds | null): Generator<void, FileIds> {
  const { file } = options;
  const inBook = { symbols: inFile(book?.symbols ?? [], file), references: inFile(book?.references ?? [], file) };
  if (book?.file === file) return inBook;
  const alone = yield* readIdsIn(new DocumentReadings(content, options), file);
  const own = [alone];
  // Its title is that of a chapter elsewhere. The book has read it as one, but only with the conditions as they are there.
  if (alone.hasTitle && options.start !== 'chapter' && (book?.files.has(file) !== true || hasConditions(content))) own.push(yield* readIdsIn(new DocumentReadings(content, { ...options, start: 'chapter' }), file));
  return {
    symbols: orderedSymbols([...inBook.symbols, ...own.flatMap(({ symbols }) => symbols)]),
    references: orderedReferences([...own.flatMap(({ references }) => references), ...inBook.references]),
  };
}
