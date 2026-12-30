import { isDeepStrictEqual } from 'node:util';
import { DocumentReadings, KeptSections, readStructure, type ConditionAnswers, type DocumentStructure, type Reading, type ReadOptions, type Until } from '../../src/reader';
import { DocumentText } from '../../src/reader/document-text';
import { readPiecesInSteps } from '../../src/reader/pieces';
import { skipsFrontMatter } from '../../src/reader/reading-run';
import { inOneGo } from '../../src/reader/steps';
import { BOOK, diceFor, edited, randomBook, SETTINGS, type Files, type RandomBook } from './random-books';

/** How often a book is changed. */
const EDITS = 6;

/** Where what was kept gives another answer than a reading of the text of now. */
export interface Difference {
  /** What was compared. */
  readonly what: string;
  readonly kept: unknown;
  readonly fresh: unknown;
  /** The texts from the first to the last. */
  readonly steps: readonly Files[];
}

/** What came out for one book. */
export interface Comparison {
  /** How many results were compared. */
  readonly checks: number;
  /** How many lines were read by those who keep what they have. */
  readonly linesKept: number;
  /** How many lines were read by those who do not. */
  readonly linesFresh: number;
  /** The first difference, or null without any. */
  readonly difference: Difference | null;
}

const inOrder = (map: ReadonlyMap<string, unknown>): unknown => [...map].toSorted(([one], [other]) => (one < other ? -1 : 1));

/** A structure in which things that have no order are in one. */
function sorted({ lines, firstTimes, levelOffsets, doubtfulLines, attributes, shownAttributes, ...others }: Reading): Record<string, unknown> {
  return {
    ...others, lines: inOrder(lines), firstTimes: inOrder(firstTimes), levelOffsets: inOrder(levelOffsets), attributes: inOrder(attributes), shownAttributes: inOrder(shownAttributes),
    doubtfulLines: inOrder(new Map([...doubtfulLines].map(([file, numbers]) => [file, [...numbers].toSorted((one, other) => one - other)]))),
  };
}

/** All a structure says about one file. */
const partOf = ({ events, lines, blocks, markup, firstTimes }: DocumentStructure, file: string): Record<string, unknown> => ({
  events: events.filter(({ type, place }) => type !== 'include' && place.file === file), lines: lines.get(file), blocks: blocks.filter(({ opening }) => opening.file === file),
  markup: markup.flatMap((text) => text.lines.filter(({ place }) => place.file === file).map(({ text: shown, place }) => ({ shown, place }))), firstTimes: firstTimes.get(file),
});

/** How often a reading includes a file, up to the last time it was read. */
const timesOf = ({ events }: DocumentStructure, file: string): number => 1 + Math.max(-1, ...events.flatMap((event) => (event.type === 'include' && event.file === file ? [event.repeat] : [])));

/** Leads from two things that differ to the smallest parts of them that do. */
function narrowed(what: string, kept: unknown, fresh: unknown): Pick<Difference, 'what' | 'kept' | 'fresh'> {
  const entriesOf = (value: unknown): ReadonlyArray<readonly [string, unknown]> => {
    if (value instanceof Map || value instanceof Set) return entriesOf([...value]);
    return typeof value === 'object' && value !== null ? Object.entries(value) : [];
  };
  const others = new Map(entriesOf(kept));
  const found = others.size === entriesOf(fresh).length ? entriesOf(fresh).find(([name, value]) => !isDeepStrictEqual(others.get(name), value)) : undefined;
  return found === undefined ? { what, kept, fresh } : narrowed(`${what}.${found[0]}`, others.get(found[0]), found[1]);
}

/** Compares what was kept with what is read anew. */
class BookCheck {
  checks = 0;
  linesKept = 0;
  linesFresh = 0;
  difference: Difference | null = null;
  readonly steps: Files[] = [];

  /** Notes the first difference. */
  compare(what: string, kept: Record<string, unknown>, fresh: Record<string, unknown>): void {
    this.checks++;
    if (!isDeepStrictEqual(kept, fresh)) this.difference ??= { ...narrowed(what, kept, fresh), steps: [...this.steps] };
  }

  /** Compares all of a reading, or what it says about the file it stops behind. */
  compareReading(readings: DocumentReadings, options: ReadOptions, text: string, answers: ConditionAnswers, areAttributes: boolean, file: string | null): void {
    const fresh = readStructure(text, { ...options, answers, answersAreAttributes: areAttributes });
    const times = file === null ? 0 : timesOf(fresh, file);
    if (file !== null && times === 0) return;
    const until: Until | null = file === null ? null : { file, times };
    const kept = readings.read(answers, areAttributes, until);
    const what = JSON.stringify({ answers: [...answers], areAttributes, until });
    this.linesFresh += fresh.lineCount;
    this.compare(what, until === null ? sorted(kept) : partOf(kept, until.file), until === null ? sorted({ ...fresh, answers }) : partOf(fresh, until.file));
  }
}

/** The lines of a book at which its pieces start. */
function endsIn(book: RandomBook, files: Files): number[] {
  const options = book.optionsFor(files);
  const { pieces } = inOneGo(readPiecesInSteps(new DocumentText(BOOK, files[BOOK], skipsFrontMatter(options)), options, null));
  return pieces.map(({ from }) => from);
}

/**
 * Reads an invented book and changes it a few times. After each change all is read with what was kept, in several
 * settings, and again from the first line.
 *
 * @param seed - The seed of the run.
 * @param index - The number of the book in it.
 * @returns How much was compared, and the first difference.
 */
export function compareKeptWithFresh(seed: number, index: number): Comparison {
  const dice = diceFor(seed, index);
  const book = randomBook(dice);
  const check = new BookCheck();
  const sections = new KeptSections();
  // One is asked for the whole book and the other one for a chapter only, as an editor does for the open file.
  let whole: DocumentReadings | null = null;
  let open: DocumentReadings | null = null;
  const chapter = ['a.adoc', 'b.adoc', 'c.adoc'][dice(3)];
  let files = book.files;
  for (let edit = 0; edit <= EDITS && check.difference === null; edit++) {
    if (edit > 0) files = edited(dice, files, endsIn(book, files));
    check.steps.push(files);
    const options = book.optionsFor(files);
    const text = files[BOOK];
    whole = new DocumentReadings(text, options, whole);
    open = new DocumentReadings(text, options, open);
    for (let count = 1 + dice(4); count > 0; count--) {
      const answers = SETTINGS[dice(SETTINGS.length)];
      const areAttributes = dice(3) !== 0;
      check.compareReading(whole, options, text, answers, areAttributes, null);
      check.compareReading(open, options, text, answers, areAttributes, chapter);
    }
    const fresh = new KeptSections();
    check.compare('sections', { sections: sections.read(text, options) }, { sections: fresh.read(text, options) });
    check.linesKept += whole.linesRead + open.linesRead + sections.linesRead;
    check.linesFresh += fresh.linesRead;
  }
  const { checks, linesKept, linesFresh, difference } = check;
  return { checks, linesKept, linesFresh, difference };
}
