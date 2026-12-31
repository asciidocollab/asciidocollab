import { NO_ANSWERS, type ConditionAnswers } from './conditions';
import { withAnswers } from './document-attributes';
import type { ValuesAhead } from './text-body';
import { joinDocument } from './document-parts';
import { DocumentText } from './document-text';
import type { Reading, ReadInSteps, ReadOptions } from './read-options';
import { ReadingRun, skipsFrontMatter } from './reading-run';
import { isAtLimit, nothingSpent } from './spent';
import { inNoSteps, inOneGo, Pace } from './steps';
import type { DocumentStructure, IncludeEvent, LineKind, Place, SkippedRegion } from './structure';

/**
 * Reads a document as Asciidoctor does and says what each of its lines is.
 *
 * @param content - The text of the document.
 * @param options - What it is read with.
 * @returns The kinds of its lines, and the titles, ids, entries, includes, markup and skipped regions in it.
 */
export function readStructure(content: string, options: ReadOptions): DocumentStructure {
  const text = new DocumentText(options.file, content, skipsFrontMatter(options));
  const readWith = (ahead: ValuesAhead | null) => {
    const spent = nothingSpent();
    const run = new ReadingRun(text, options, { mark: null, spent, pace: new Pace(), ahead, look: () => {} });
    return { spent, recorder: run.recorder, ...inOneGo(run.read()) };
  };
  const first = readWith(null);
  const { ahead } = first.shown;
  const { spent, recorder, attributes, shown } = ahead === null ? first : readWith(ahead);
  const answers = options.answersAreAttributes === true ? (options.answers ?? NO_ANSWERS) : NO_ANSWERS;
  const end = { attributes: withAnswers(attributes.all, answers), shownAttributes: withAnswers(shown.all, answers), isLimited: isAtLimit(spent) };
  return joinDocument(options.file, text.all, [recorder.takePart([])], end);
}

/** How often a document is read at most to see its regions one by one. */
const MAX_READINGS = 16;

/** After how many lines it is not read for one more region alone, as a long book would take too long to read that often. */
export const MAX_LINES_READ = 100_000;

/** How often it is read after that, with as many of the regions left at once as go together. */
export const MAX_READINGS_TOGETHER = 4;

/** After how many lines it is not read once more at all. */
export const MAX_LINES_READ_TOGETHER = 4 * MAX_LINES_READ;

/** How many combinations of conditions are tried for it. */
export const MAX_TRIES = 64;

/** The readings of a document that together see its regions. */
export interface RegionReadings {
  /** The first is the one of the render; each other one gives some conditions another answer. */
  readonly readings: readonly Reading[];
  /** The numbers of the lines of the file that every reading leaves out. */
  readonly unreadLines: readonly number[];
}

/** What the lines of a file are; none for one that was not read. */
export const kindsIn = ({ lines }: DocumentStructure, file: string): readonly LineKind[] => lines.get(file) ?? [];

/**
 * Finds answers with which many regions are read at once.
 *
 * @param waiting - What each of the regions needs that wait, or each of some lines.
 * @returns What opens the first of them and all others that do not need an opposite answer.
 */
export function needsTogether(waiting: Iterable<ConditionAnswers>): ConditionAnswers {
  const together = new Map<string, boolean | string>();
  for (const needs of waiting) {
    const isOpposite = [...needs].some(([name, answer]) => (together.get(name) ?? answer) !== answer);
    if (isOpposite) continue;
    for (const [name, answer] of needs) together.set(name, answer);
  }
  return together;
}

/** Reads a document with some answers given. */
export function readWith(answers: ConditionAnswers, content: string, options: ReadOptions): Reading {
  const { known, answersAreAttributes = false } = options;
  if (known?.isOf(content, options) === true) return known.read(answers, answersAreAttributes);
  return { ...readStructure(content, { ...options, answers }), answers };
}

/** Tells sets of answers apart. */
export const keyOf = (answers: ConditionAnswers): string => [...answers].map((one) => JSON.stringify(one)).toSorted().join('\n');

/**
 * Reads a document as often as it takes for every conditional region to be read once: as the render does, and then
 * with other answers to its conditions. An attribute, or a comparison written the same way, has the same answer all through
 * a reading, as if the render had set or unset it for good.
 *
 * @param content - The text of the document.
 * @param options - What it is read with.
 * @returns The readings, and the lines none of them reads.
 */
export function readEveryRegion(content: string, options: ReadOptions): RegionReadings {
  return inOneGo(readRegionsInSteps(options, (answers) => inNoSteps(readWith(answers, content, options))));
}

/**
 * The same with a pause between two steps, in which something else may run.
 *
 * @param options - The file, and what its conditions are told at first.
 * @param read - Reads the document with some answers.
 * @returns What {@link readEveryRegion} finds.
 */
export function* readRegionsInSteps({ file, answers: start = NO_ANSWERS }: Pick<ReadOptions, 'file' | 'answers'>, read: ReadInSteps): Generator<void, RegionReadings> {
  const first = yield* read(start);
  const readings = [first];
  let unreadLines = kindsIn(first, file).flatMap((kind, index) => (kind === 'skipped' ? [index + 1] : []));
  const tried = new Set([keyOf(start)]);
  const queue = [first];
  let linesRead = first.work;
  const mayHelp = ({ lines, place }: SkippedRegion): boolean => lines.has(file) && (place.file !== file || (unreadLines.at(-1) ?? 0) >= place.line);
  const add = (reading: Reading): void => {
    linesRead += reading.work;
    const left = unreadLines.filter((line) => !readsLine(reading, file, line));
    if (left.length < unreadLines.length) readings.push(reading);
    unreadLines = left;
  };
  // Region by region first, as those that are read together can be variants of each other.
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    for (const region of next.skippedRegions) {
      if (!mayHelp(region) || readings.length >= MAX_READINGS || tried.size > MAX_TRIES || linesRead > MAX_LINES_READ) continue;
      const answers = new Map([...next.answers, ...region.needs]);
      const key = keyOf(answers);
      if (tried.has(key)) continue;
      tried.add(key);
      const reading = yield* read(answers);
      add(reading);
      queue.push(reading);
    }
  }
  // Then on with as many of the regions left at once as go together, a few times, as those can have others in them.
  let last = first;
  for (let count = 0; count < MAX_READINGS_TOGETHER && linesRead <= MAX_LINES_READ_TOGETHER; count++) {
    const waiting = last.skippedRegions.filter((region) => mayHelp(region));
    const needs = needsTogether(waiting.map((region) => region.needs));
    if (needs.size === 0) break;
    last = yield* read(new Map([...last.answers, ...needs]));
    add(last);
  }
  return { readings, unreadLines };
}

/** Whether a reading has a line of a file, and no condition leaves it out. */
export const readsLine = (reading: DocumentStructure, file: string, line: number): boolean => reading.lines.get(file)?.[line - 1] !== 'skipped';

/**
 * For each file with an include whose text is not known, the line of the first one. An include of such a file is one too.
 */
function linesToTheUnknown(includes: readonly IncludeEvent[]): ReadonlyMap<string, number> {
  const lines = new Map<string, number>();
  const placesOf = new Map<string, Place[]>();
  for (const { file, place } of includes) {
    if (file === null) continue;
    const places = placesOf.get(file);
    if (places === undefined) placesOf.set(file, [place]);
    else places.push(place);
  }
  const waiting = includes.filter((include) => include.outcome === 'unavailable').map((include) => include.place);
  for (let place = waiting.pop(); place !== undefined; place = waiting.pop()) {
    const { file, line } = place;
    const known = lines.get(file);
    lines.set(file, Math.min(line, known ?? line));
    if (known === undefined) waiting.push(...(placesOf.get(file) ?? []));
  }
  return lines;
}

/** The files that are read, be it once more, below an include whose text is not known. */
function filesBelow(includes: readonly IncludeEvent[], unknown: ReadonlyMap<string, number>): ReadonlySet<string> {
  const below = new Set<string>();
  for (let count = -1; count < below.size; ) {
    count = below.size;
    for (const { file, place } of includes) if (file !== null && (below.has(place.file) || place.line > (unknown.get(place.file) ?? Infinity))) below.add(file);
  }
  return below;
}

/**
 * Finds what stands below an include whose text is not known, which could have opened a block or set an attribute.
 *
 * @param structure - The reading.
 * @returns For a file, the last line that no such include stands above.
 */
export function lastSureLines({ events }: Pick<DocumentStructure, 'events'>): (file: string) => number {
  const includes = events.filter((event) => event.type === 'include');
  const unknown = linesToTheUnknown(includes);
  const below = filesBelow(includes, unknown);
  return (file) => (below.has(file) ? 0 : (unknown.get(file) ?? Infinity));
}

/** What a line becomes the title of a section instead of, when the next one underlines it. */
const TITLE_KINDS: ReadonlySet<LineKind> = new Set(['text', 'item', 'term', 'macro', 'verbatim', 'passthrough', 'fence']);

/** What is not read at all. */
const UNSURE_KINDS: ReadonlySet<LineKind> = new Set(['skipped', 'too-deep', 'unread']);

/**
 * The lines of a file a reading cannot vouch for: those left out by a condition or an include, those nested deeper than
 * the reader goes, and all below an include whose text is not known, which could open a block or set an attribute. The line
 * right above such an include is one too where a line in the include can make it a title, and so are the rows of a table that such an include stands in.
 *
 * @param structure - The reading.
 * @param file - The name of one that was read.
 * @returns The numbers of the lines, in order.
 */
export function unsureLines(structure: DocumentStructure, file: string): number[] {
  const includes = structure.events.filter((event) => event.type === 'include');
  const lastSure = lastSureLines(structure)(file);
  const linesAbove = new Set(includes.flatMap(({ outcome, above }) => (outcome === 'unavailable' && above?.file === file ? [above.line] : [])));
  // A title is none any more when the include puts something between it and the line that underlines it.
  const underlined = new Set(structure.events.flatMap((event) => (event.type === 'heading' && event.isUnderlined && event.place.file === file ? [event.place.line] : [])));
  const isUnsure = (kind: LineKind, line: number): boolean =>
    UNSURE_KINDS.has(kind) || line > lastSure || structure.doubtfulLines.get(file)?.has(line) === true || (linesAbove.has(line) && (TITLE_KINDS.has(kind) || (kind === 'title' && underlined.has(line))));
  return kindsIn(structure, file).flatMap((kind, index) => (isUnsure(kind, index + 1) ? [index + 1] : []));
}
