import { DocumentReadings, resolveReference, type DeadLinks, type OwnReading, type ProjectSymbol, type Reading, type ReadOptions, type Until } from '@asciidocollab/asciidoc-core';
import { inOneGo } from '../steps';
import type { SectionOutlineEntry } from './asciidoc-outline';
import type { ProjectSymbolIndex } from './asciidoc-symbol-index';
import { fileReadingOf, NOTHING_READ, shownReadingOf, withLinesNotTaken, type FileReading } from './file-reading';
import { readOptionsFor } from './read-options';
import { ReadingStore } from './reading-store';

/** What the readings need to know of the project. */
type Project = Pick<ProjectSymbolIndex, 'getContent' | 'resolveInclude' | 'regionStart' | 'unsetAbove' | 'inheritedOffset' | 'pathOf'>;

/** How the lines of a file are found. */
interface FileInBook {
  /** Whether it is read by itself: the book does not have it, only shows it as an example, or may lack something above it. */
  readonly isAlone: boolean;
  /** Behind which place nothing of it comes any more, or null where the whole book is read for it. */
  readonly until: Until | null;
}

/** Kinds of lines a file has where it is only shown as it is written. */
const AS_WRITTEN = new Set(['verbatim', 'passthrough', 'blank', 'directive', 'include', 'skipped', 'unread']);

/** What stands in front of a title. */
const MARKER = /[=#]{1,6}[ \t]+$/;

const countLines = (content: string): number => content.split(/\r\n|\n|\r/).length;

/** The number of the line with a place. */
const lineAt = (content: string, offset: number): number => countLines(content.slice(0, offset));

/** The includes that bring a file. */
const includesOf = ({ events }: Reading, file: string) => events.flatMap((event) => (event.type === 'include' && event.file === file && event.outcome === 'read' ? [event] : []));

/** Whether a file is an example wherever it is included: between two fences that both stand in the file with the include. */
function isExample({ reading }: OwnReading, file: string): boolean {
  if (!(reading.lines.get(file) ?? []).every((kind) => AS_WRITTEN.has(kind))) return false;
  // A verse has text in it, and no example.
  const blocks = reading.blocks.filter(({ terminator }) => !terminator.startsWith('_'));
  return includesOf(reading, file).every(({ place }) => blocks.some(({ opening, closing }) => opening.file === place.file && closing?.file === place.file && opening.line < place.line && place.line < closing.line));
}

/** Whether the text of a file that is included above another one is not known. */
function lacksText({ events }: Reading, file: string): boolean {
  const unknown = events.findIndex((event) => event.type === 'include' && event.outcome === 'unavailable');
  return unknown !== -1 && !events.slice(0, unknown).some((event) => event.type === 'include' && event.file === file);
}

/** What the readings of a book say of its files, with the texts of all others as they were indexed. */
export class BookReadings {
  private readonly places = new Map<string, FileInBook>();
  private indexedReadings: DocumentReadings | null = null;

  /**
   * Starts with what is known from before.
   *
   * @param project - The texts, and what is in effect at the top of each file.
   * @param root - The main file.
   * @param store - The readings of the texts before.
   */
  constructor(private readonly project: Project, private readonly root: string, private readonly store = new ReadingStore()) {}

  /** The readings of the book as it was indexed. They are made as somebody asks for them. */
  get indexed(): DocumentReadings {
    return (this.indexedReadings ??= this.with(this.root, this.textOf(this.root)));
  }

  /**
   * Reads the lines of a file, each as the book has it, from what is known of the text before.
   *
   * @param file - One of the project.
   * @param content - Its text as it is now.
   * @returns What they are. After a step there is first what the document shows of them.
   */
  *linesInSteps(file: string, content: string): Generator<FileReading | void, FileReading> {
    const { isAlone, until } = this.placeOf(file);
    const readings = isAlone ? this.alone(file, content) : this.store.readingsOf(file === this.root ? 'book' : 'open', ...this.bookWith(file, content), file);
    const document = yield* readings.readInSteps(new Map(), true, until);
    const kinds = document.lines.get(file) ?? [];
    const lineCount = countLines(content);
    const isPart = !isAlone && file !== this.root && kinds.includes('unread');
    const alone = isPart ? fileReadingOf(yield* this.store.readingsOf('part', content, readOptionsFor(this.project, file)).ownInSteps(file), file, lineCount) : NOTHING_READ;
    if (document.skippedRegions.length > 0) yield withLinesNotTaken(shownReadingOf(document, file), alone, (line) => kinds[line - 1] !== 'unread');
    const own = yield* readings.ownInSteps(file, until);
    return withLinesNotTaken(fileReadingOf(own, file, lineCount), alone, (line) => kinds[line - 1] !== 'unread' || own.readings.some(({ lines }) => lines.has(line)));
  }

  /**
   * Reads a file by itself, with its titles at the levels that are written in it.
   *
   * @param file - One of the project.
   * @param content - Its text as it is now.
   * @returns What its lines are.
   */
  withOwnLevels(file: string, content: string): FileReading {
    const options = readOptionsFor(this.project, file);
    const attributes = new Map([...options.attributes].filter(([name]) => name !== 'leveloffset'));
    return fileReadingOf(new DocumentReadings(content, { ...options, attributes }).own(file), file, countLines(content));
  }

  /**
   * Finds the cross references of a file that lead nowhere, each as its line is read.
   *
   * @param file - One of the project.
   * @param content - Its text as it is now.
   * @param isNamed - Says what the texts of the project have, for what no reading can say.
   * @returns Those in the file.
   */
  *deadLinksInSteps(file: string, content: string, isNamed: (target: string) => boolean): Generator<void, DeadLinks> {
    return yield* this.around(file, content).deadLinksInSteps(file, isNamed);
  }

  /**
   * Finds the titles and anchors of a file, each with the names it has as its line is read.
   *
   * @param file - One of the book.
   * @returns Those in the indexed text.
   */
  *symbolsInSteps(file: string): Generator<void, ProjectSymbol[]> {
    const book = this.indexed;
    const { readings } = yield* book.ownInSteps(file);
    const content = this.textOf(file);
    return readings.flatMap(({ headings, reading, lines }, index) => [
      ...headings.filter(({ heading }) => heading.isTarget).flatMap(({ heading: { place }, names }) => {
        const marker = MARKER.exec(content.slice(Math.max(0, place.from - 100), place.from))?.[0] ?? '';
        return names.map((name): ProjectSymbol => ({ kind: 'section', name, fileId: file, range: { from: place.from - marker.length, to: place.to } }));
      }),
      // Another reading than that of the document has the lines of the document as well.
      ...book.idsOf(reading).symbols.filter(({ kind, fileId, range }) => kind === 'anchor' && fileId === file && (index === 0 || lines.has(lineAt(content, range.from)))),
    ]);
  }

  /**
   * Finds what a cross reference on a line can lead to.
   *
   * @param file - The file with the line.
   * @param content - Its text as it is now.
   * @param line - The number of the line.
   * @returns The titles and anchors that the reading of this line has on the page.
   */
  symbolsFor(file: string, content: string, line: number): readonly ProjectSymbol[] {
    const readings = this.around(file, content);
    const own = readings.own(file).readings.findLast(({ lines }) => lines.has(line));
    return readings.idsOf(readings.read(own?.reading.answers ?? new Map(), true)).symbols;
  }

  /**
   * Finds the place a cross reference leads to.
   *
   * @param target - What it is written with.
   * @param from - The file and line it stands on, and the text of the file as it is now.
   * @returns The file and the number of the line, or null where the reading of that line has no such name.
   */
  definitionOf(target: string, { file, content, line }: { readonly file: string; readonly content: string; readonly line: number }): { readonly file: string; readonly line: number } | null {
    const symbol = resolveReference({ kind: 'xref', target, fileId: file, range: { from: 0, to: 0 } }, [...this.symbolsFor(file, content, line)]);
    if (symbol === 'unresolved') return null;
    const text = symbol.fileId === file ? content : this.textOf(symbol.fileId);
    return { file: symbol.fileId, line: lineAt(text, symbol.range.from) };
  }

  /**
   * Tells whether some reading shows two symbols together.
   *
   * @param symbols - Some of the book.
   * @returns Those that a reading shows beside another one of them.
   */
  shownTogether(symbols: readonly ProjectSymbol[]): ProjectSymbol[] {
    const book = this.indexed;
    const together = new Set<ProjectSymbol>();
    const placed = symbols.map((symbol) => ({ symbol, line: lineAt(this.textOf(symbol.fileId), symbol.range.from) }));
    for (const { symbol, line } of placed) {
      const own = book.own(symbol.fileId).readings.findLast((one) => one.lines.has(line));
      const { lines: kinds } = own === undefined || own.reading.answers.size === 0 ? book.read(new Map(), true) : book.read(own.reading.answers, true);
      const shown = placed.filter((other) => !['skipped', undefined].includes(kinds.get(other.symbol.fileId)?.[other.line - 1]));
      if (shown.length > 1) for (const one of shown) together.add(one.symbol);
    }
    return symbols.filter((symbol) => together.has(symbol));
  }

  /**
   * Lists the titles of the whole book as it is shown.
   *
   * @param file - The open file.
   * @param content - Its text as it is now.
   * @param start - What is in effect at the top of the book, where another render than the HTML preview is asked for.
   * @returns The titles with the files and lines they stand on, or null where the book does not have the file.
   */
  outline(file: string, content: string, start: ReadonlyMap<string, string> | null = null): SectionOutlineEntry[] | null {
    const [text, options] = this.bookWith(file, content);
    if (start === null) this.store.forget('pdf');
    const book = start === null ? this.with(file, content) : this.store.readingsOf('pdf', text, { ...options, attributes: start, locked: new Set() });
    const { events, lines } = book.read(new Map(), true);
    if (!lines.has(file)) return null;
    return events.flatMap((event) => {
      if (event.type !== 'heading' || event.role === 'discrete' || event.isNested) return [];
      const { place, level, shownTitle } = event;
      return [{ level, title: shownTitle.trim(), line: place.line, from: place.from, sourceFileId: place.file, sourcePath: this.project.pathOf(place.file) ?? place.file, sourceLine: place.line, isOpenFile: place.file === file }];
    });
  }

  /** The text of a file as it was indexed, empty for one that is not known. */
  private textOf(file: string): string {
    return this.project.getContent(file) ?? '';
  }

  /** The readings of the book where one of its files has another text. */
  private with(file: string, content: string): DocumentReadings {
    return this.store.readingsOf('book', ...this.bookWith(file, content));
  }

  /** The readings with a file in them: those of the book, or of the file by itself. */
  private around(file: string, content: string): DocumentReadings {
    return this.placeOf(file).isAlone ? this.alone(file, content) : this.with(file, content);
  }

  private alone(file: string, content: string): DocumentReadings {
    return this.store.readingsOf('open', content, readOptionsFor(this.project, file), file);
  }

  /** The text of the book and what it is read with, where one of its files has another text than the indexed one. */
  private bookWith(file: string, content: string): [string, ReadOptions] {
    const options = readOptionsFor(this.project, this.root);
    if (file === this.root) return [content, options];
    const resolveInclude: ReadOptions['resolveInclude'] = (...question) => {
      const answer = options.resolveInclude(...question);
      return typeof answer === 'object' && answer.file === file ? { file, content } : answer;
    };
    return [this.textOf(this.root), { ...options, resolveInclude }];
  }

  /** Where the indexed book has a file. A key in the file does not look for it again. */
  private placeOf(file: string): FileInBook {
    if (file === this.root) return { isAlone: false, until: null };
    const known = this.places.get(file) ?? this.findPlace(file);
    this.places.set(file, known);
    return known;
  }

  private findPlace(file: string): FileInBook {
    const book = this.indexed;
    const [own, ...others] = inOneGo(book.ownInSteps(file)).readings;
    const titles = others.flatMap(({ headings }) => headings);
    if (own === undefined || (isExample(own, file) && titles.length === 0) || lacksText(own.reading, file)) return { isAlone: true, until: null };
    const times = includesOf(book.read(new Map(), true), file).length;
    // Only a condition behind the last place can bring the file where it has a title.
    const isBehind = titles.some(({ heading: { place } }) => (place.repeat ?? 0) >= times);
    return { isAlone: false, until: times === 0 || isBehind ? null : { file, times } };
  }
}
