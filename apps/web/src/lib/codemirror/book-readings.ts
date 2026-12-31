import {
  differsByRender, DocumentReadings, filesOf, firstThat, gatingScope, holdsDirectives, MAY_NAME, PDF_RENDER_INTRINSIC_ATTRIBUTES, readStructure, RENDER_INTRINSIC_ATTRIBUTES, renderGatingAttributes, resolveReference, substitutePathAttributes,
  type ConditionAnswers, type DeadLinks, type FilesOfReading, type FileViews, type FoundUse, type IncludeEvent, type KindOfUse, type LineKind, type ProjectSymbol, type Reading, type ReadOptions, type Until, type UsesByFile,
} from '@asciidocollab/asciidoc-core';
import { inOneGo } from '../steps';
import type { SectionOutlineEntry } from './asciidoc-outline';
import { codeLinesOf, earlyWithLinesNotTaken, fileReadingOf, NOTHING_READ, shownReadingOf, USES_IN_EDITOR, withLinesNotTaken, type EarlyReading, type FileReading } from './file-reading';
import { headerInPdf, pdfDocumentOf, type PdfDocument } from './pdf-document';
import { readOptionsFor, type ProjectTexts } from './read-options';
import { ReadingStore } from './reading-store';

/** What the readings need to know of a project. */
export interface BookProject extends ProjectTexts {
  /**
   * Finds where a file is.
   *
   * @param fileId - One the project has or had.
   * @returns Its path in the project, or null where that is not known.
   */
  pathOf(fileId: string): string | null;
  /** The attributes the project sets for its documents, by name. */
  readonly renderOptions: ReadonlyMap<string, string>;
}

/** The text of a file as the editor has it, which can be newer than the indexed one. */
export interface OpenText {
  /** The file. */
  readonly file: string;
  /** Its text. */
  readonly content: string;
}

/** What stands around the lines of a file. */
export interface Surroundings {
  /** Whether the file is read by itself, so that nothing is known of the order of others. */
  readonly isAlone: boolean;
  /** Whether a text above it is still to be loaded. */
  readonly isUnsure: boolean;
  /** What its lines are in the document. */
  readonly kinds: readonly LineKind[];
  /** The numbers of its lines with code. */
  readonly code: ReadonlySet<number>;
  /** The numbers of those with an include that names no file. */
  readonly unresolved: ReadonlySet<number>;
  /**
   * Finds where the document includes a file first, or a condition brings the file that is asked about.
   *
   * @param file - Any.
   * @returns The numbers of the lines with the includes that lead to it, from the main file on; null where none is known.
   */
  pathTo(file: string): readonly number[] | null;
  /**
   * Finds how each line of a file is read, with the least that the conditions around it ask for.
   *
   * @param file - One of the document.
   * @returns The readings by the number of the line. One that nothing can show is not among them.
   */
  readingsInSteps(file: string): Generator<void, ReadonlyMap<number, Reading>>;
}

type Format = 'page' | 'pdf';

const FORMATS: readonly Format[] = ['page', 'pdf'];

/** The files each format is made of. */
export type FilesByFormat = Readonly<Record<Format, FilesOfReading>>;

/** The attributes that say what a document is rendered to. No document sets them. */
const FORMAT_NAME = /^(?:base)?backend(?:-[^-]+)?$/i;

type BookOptions = ReturnType<typeof readOptionsFor>;

const DEFINITIONS: ReadonlySet<KindOfUse> = new Set(['definition']);

const IMAGES: ReadonlySet<KindOfUse> = new Set(['image']);

const BLOCK_IMAGE = 'image::';
const INLINE_IMAGE = 'image:';

const NO_FOLDER = { html: new Set<string>() };

/** A macro in the text of a file. */
export interface MacroInText {
  /** The offset at which it starts. */
  readonly at: number;
  /** What it names, as it is written. */
  readonly target: string;
  /** Whether it is part of a text, with one colon. */
  readonly isInline: boolean;
}

/** What an image is looked for with. */
export interface PlacedImage {
  /** Its target with the values of the attributes in it. */
  readonly target: string;
  /** The folder in front of that, empty for that of the project. */
  readonly folder: string;
}

/** How the lines of a file are found. */
interface FileInBook {
  /** Whether it is read by itself: the book does not have it, only shows it as an example, or may lack something above it. */
  readonly isAlone: boolean;
  /** Behind which place nothing of it comes any more, or null where the whole book is read for it. */
  readonly until: Until | null;
}

/** What stands in front of a title. */
const MARKER = /[=#]{1,6}[ \t]+$/;

const countLines = (content: string): number => content.split(/\r\n|\n|\r/).length;

/** The number of the line with a place. */
const lineAt = (content: string, offset: number): number => countLines(content.slice(0, offset));

/** An anchor whose id has an attribute in it. A setting that no reading was made for can leave that without a text. */
const WITH_ATTRIBUTE = /\[\[([^\]\n,[]*\{[^\]\n,[]*)/g;

/** The offsets behind the line breaks of a text, for one who asks for the lines of many places in it. */
const lineStartsIn = (content: string): number[] => Array.from(content.matchAll(/\r\n|\n|\r/g), ({ index, 0: lineBreak }) => index + lineBreak.length);

/** The includes that bring a file. */
const includesOf = ({ events }: Reading, file: string) => events.flatMap((event) => (event.type === 'include' && event.file === file && event.outcome === 'read' ? [event] : []));

/** Whether the text of a file that is included above another one is not known. */
function lacksText({ events }: Reading, file: string): boolean {
  const unknown = events.findIndex((event) => event.type === 'include' && event.outcome === 'unavailable');
  return unknown !== -1 && !events.slice(0, unknown).some((event) => event.type === 'include' && event.file === file);
}

/** What the lines of a file are in the readings of a document. */
function* readingIn(readings: DocumentReadings, file: string, content: string, until: Until | null): Generator<void, FileReading> {
  const uses = yield* readings.usesOfLinesInSteps({ files: [file], kinds: USES_IN_EDITOR }, until);
  return fileReadingOf(yield* readings.ownInSteps(file, until), file, countLines(content), uses.get(file) ?? []);
}

/** What the readings of a book say of its files, with the texts of all others as they were indexed. */
export class BookReadings {
  private readonly places = new Map<string, FileInBook>();
  private indexedReadings: DocumentReadings | null = null;
  private indexedForPdf: DocumentReadings | null = null;
  private files: FilesByFormat | null = null;
  /** What each format sets before the first line of the book, once somebody has asked. */
  private starts: Readonly<Record<Format, ReadonlyMap<string, string>>> | null = null;
  /** What the preview has before the first line of the book. */
  private readonly start: ReadonlyMap<string, string>;

  /** What {@link idsWithAttributes} has found, or null as long as nobody has asked. */
  private partlyWritten: ReadonlySet<string> | null = null;

  /**
   * Starts with what is known from before.
   *
   * @param project - The texts, and what the project sets.
   * @param root - The main file.
   * @param store - The readings of the texts before.
   */
  constructor(private readonly project: BookProject, readonly root: string, private readonly store = new ReadingStore()) {
    this.start = new Map(gatingScope(renderGatingAttributes(RENDER_INTRINSIC_ATTRIBUTES, project.renderOptions)));
  }

  /** The readings of the book as it was indexed. They are made as somebody asks for them. */
  get indexed(): DocumentReadings {
    return (this.indexedReadings ??= this.with(this.root, this.textOf(this.root)));
  }

  /** The same for a PDF of the book. */
  private get indexedPdf(): DocumentReadings {
    return (this.indexedForPdf ??= this.pdfReadings(...this.bookWith(this.root, this.textOf(this.root))));
  }

  /** The files that the page and the PDF of the book are made of. */
  get filesByFormat(): FilesByFormat {
    return inOneGo(this.filesByFormatInSteps());
  }

  private *filesByFormatInSteps(found?: FilesOfReading): Generator<void, FilesByFormat> {
    if (this.files !== null) return this.files;
    const page = found ?? (yield* this.filesIn(this.indexed));
    // A chapter of which the page shows nothing can be a text in the PDF.
    const isHidden = [...page.examples].some((file) => holdsDirectives(this.project.pathOf(file) ?? file));
    const pdf = !isHidden && this.indexed.hasSameFilesFor(differsByRender) ? page : yield* this.filesIn(this.indexedPdf);
    return (this.files = { page, pdf });
  }

  /**
   * Finds the files of the page and those only the PDF has.
   *
   * @param isMissing - Whether the text of a file is still to come. While the page has such files, the PDF is not read.
   * @returns The files, those that both only show as they are written, and the includes that bring nothing.
   */
  *filesInSteps(isMissing?: (file: string) => boolean): Generator<void, FilesOfReading> {
    const ofPage = this.files?.page ?? (yield* this.filesIn(this.indexed));
    if (isMissing !== undefined && ofPage.files.some((file) => isMissing(file))) return ofPage;
    const { page, pdf } = yield* this.filesByFormatInSteps(ofPage);
    if (pdf === page) return page;
    const texts = new Set([page, pdf].flatMap(({ files, examples }) => files.filter((file) => !examples.has(file))));
    const known = new Set(page.missing.map(({ file, range }) => `${range.from} ${file}`));
    return {
      files: [...new Set([...page.files, ...pdf.files])],
      examples: new Set([...page.examples, ...pdf.examples].filter((file) => !texts.has(file))),
      missing: [...page.missing, ...pdf.missing.filter(({ file, range }) => !known.has(`${range.from} ${file}`))],
    };
  }

  /** What a document has at its top that says nothing, for the preview of the book. */
  get startOfBook(): ReadonlyMap<string, string> {
    return readStructure('', { file: this.root, attributes: this.start }).attributes;
  }

  /**
   * Finds what holds at the top of a file, where the book includes it first.
   *
   * @param file - One of the project.
   * @returns What each part of the render sees there: on the page, in the PDF where only that has the file, or else with
   *   the least that a condition around it needs. Null for the main file and for one that nothing includes.
   */
  startOf(file: string): FileViews | null {
    return inOneGo(this.startOfInSteps(file));
  }

  private *startOfInSteps(file: string): Generator<void, FileViews | null> {
    if (file === this.root) return null;
    let start = this.indexed.startOf(file);
    if (start === null && (this.files === null || this.files.pdf !== this.files.page)) {
      yield* this.indexedPdf.readInSteps(new Map(), true);
      start = this.indexedPdf.startOf(file);
    }
    return start ?? (yield* this.indexed.startUnderConditionInSteps(file));
  }

  /**
   * Finds the level offset at the top of a file, as the render has it where it reaches its first block for the first time.
   *
   * @param file - One of the project.
   * @returns The offset, or null where the level of the project holds: in the main file, and in one that is not included.
   */
  offsetOf(file: string): number | null {
    return file === this.root ? null : (this.indexed.read(new Map(), true).levelOffsets.get(file) ?? null);
  }

  /**
   * Finds what a file is read with, for one who reads it by itself.
   *
   * @param file - One of the project.
   * @param views - What holds at its top, for one who has found that already.
   * @returns The options for `readStructure` and `DocumentReadings`.
   */
  optionsFor(file: string, views = this.startOf(file)): BookOptions {
    return readOptionsFor(this.project, file, { book: this.start, views, levelOffset: this.offsetOf(file) });
  }

  /**
   * Reads the lines of a file, each as the book has it, from what is known of the text before.
   *
   * @param file - One of the project.
   * @param content - Its text as it is now.
   * @returns What they are. After a step there is first what the document shows of them.
   */
  *linesInSteps(file: string, content: string): Generator<EarlyReading | void, FileReading> {
    return yield* this.linesOf(this.upTo(file, content), file, content, () => this.store.readingsOf('part', content, this.optionsFor(file)));
  }

  /**
   * Finds the same for the text that was indexed, for one who looks at many files.
   *
   * @param file - One of the project.
   * @returns What its lines are.
   */
  *linesAsIndexedInSteps(file: string): Generator<unknown, FileReading> {
    const content = this.textOf(file);
    const byItself = (): DocumentReadings => new DocumentReadings(content, this.optionsFor(file));
    return yield* this.linesOf(this.placeOf(file).isAlone ? byItself() : this.indexed, file, content, byItself);
  }

  /** What the lines of a file are in some readings, and those that no include takes in the readings of the file by itself. */
  private *linesOf(readings: DocumentReadings, file: string, content: string, byItself: () => DocumentReadings): Generator<EarlyReading | void, FileReading> {
    const { isAlone, until } = this.placeOf(file);
    const document = yield* readings.readInSteps(new Map(), true, until);
    const kinds = document.lines.get(file) ?? [];
    const isPart = !isAlone && file !== this.root && kinds.includes('unread');
    const alone = isPart ? yield* readingIn(byItself(), file, content, null) : NOTHING_READ;
    if (document.skippedRegions.length > 0) yield earlyWithLinesNotTaken(shownReadingOf(document, file), alone, (line) => kinds[line - 1] !== 'unread');
    const reading = yield* readingIn(readings, file, content, until);
    if (!isPart) return reading;
    const { readings: own } = yield* readings.ownInSteps(file, until);
    return withLinesNotTaken(reading, alone, (line) => kinds[line - 1] !== 'unread' || own.some(({ lines }) => lines.has(line)));
  }

  /**
   * Reads a file by itself, with its titles at the levels that are written in it.
   *
   * @param file - One of the project.
   * @param content - Its text as it is now.
   * @returns What its lines are.
   */
  withOwnLevels(file: string, content: string): FileReading {
    const options = this.optionsFor(file);
    const attributes = new Map([...options.attributes].filter(([name]) => name !== 'leveloffset'));
    return inOneGo(readingIn(new DocumentReadings(content, { ...options, attributes }), file, content, null));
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
    const partlyWritten = this.idsWithAttributes;
    return yield* this.around(file, content).deadLinksInSteps(file, (target) => isNamed(target) || partlyWritten.has(target));
  }

  /** The ids in the book that are written with attributes, without these. */
  private get idsWithAttributes(): ReadonlySet<string> {
    if (this.partlyWritten !== null) return this.partlyWritten;
    const ids = new Set<string>();
    for (const file of this.filesByFormat.page.files) {
      for (const [, id] of this.textOf(file).matchAll(WITH_ATTRIBUTE)) ids.add(id.replaceAll(/\{[^{}]*\}/g, ''));
    }
    this.partlyWritten = ids;
    return ids;
  }

  /**
   * Finds the titles and anchors of a file, each with the names it has as its line is read.
   *
   * @param file - One of the book.
   * @returns Those in the indexed text.
   */
  *symbolsInSteps(file: string): Generator<void, ProjectSymbol[]> {
    const book = this.indexed;
    const { readings } = yield* book.ownInSteps(file, null, MAY_NAME);
    const content = this.textOf(file);
    const symbols: ProjectSymbol[] = [];
    const starts = readings.length > 1 ? lineStartsIn(content) : [];
    const lineOf = (offset: number): number => 1 + firstThat(starts, (start) => start > offset);
    for (const [index, { headings, reading, lines }] of readings.entries()) {
      for (const { heading, names } of headings) {
        if (!heading.isTarget) continue;
        const { from, to } = heading.place;
        const marker = MARKER.exec(content.slice(Math.max(0, from - 100), from))?.[0] ?? '';
        for (const name of names) symbols.push({ kind: 'section', name, fileId: file, range: { from: from - marker.length, to } });
      }
      const { symbolsByFile } = yield* book.idsOfInSteps(reading);
      // Another reading than that of the document has the lines of the document as well.
      const isOfThisReading = ({ range }: ProjectSymbol): boolean => index === 0 || lines.has(lineOf(range.from));
      for (const symbol of symbolsByFile.get(file) ?? []) {
        if (symbol.kind === 'anchor' && isOfThisReading(symbol)) symbols.push(symbol);
      }
    }
    return symbols;
  }

  /**
   * Finds where files of the book set attributes, whatever condition stands around it.
   *
   * @param files - Some of the book.
   * @returns The places by their file, in the indexed text.
   */
  definitionsInSteps(files: readonly string[]): Generator<void, UsesByFile> {
    return this.indexed.usesOfLinesInSteps({ files, kinds: DEFINITIONS });
  }

  /**
   * Finds where a file sets and shows attributes, each with its value as its line is read.
   *
   * @param text - The file with its text as it is now.
   * @returns The places, in their order.
   */
  *attributesInSteps({ file, content }: OpenText): Generator<void, readonly FoundUse[]> {
    const uses = yield* this.around(file, content).usesOfLinesInSteps({ files: [file], kinds: USES_IN_EDITOR }, this.placeOf(file).until);
    return uses.get(file) ?? [];
  }

  /**
   * Tells where the lines around those of a file stand, for one who asks why a name has no value there.
   *
   * @param text - The file with its text as it is now.
   * @returns What the document has above, below and under which condition.
   */
  *surroundingsInSteps({ file, content }: OpenText): Generator<void, Surroundings> {
    const readings = this.around(file, content);
    const { isAlone } = this.placeOf(file);
    const document = yield* readings.readInSteps(new Map(), true);
    const { readings: own } = yield* readings.ownInSteps(file);
    const paths = new Map<string, readonly number[]>([[isAlone ? file : this.root, []]]);
    // A condition can bring the file itself.
    for (const { events } of [document, ...own.map(({ reading }) => reading)]) {
      for (const event of events) {
        if (event.type !== 'include' || event.outcome !== 'read' || event.file === null || paths.has(event.file)) continue;
        const path = paths.get(event.place.file);
        if (path !== undefined) paths.set(event.file, [...path, event.place.line]);
      }
      yield;
    }
    // Those of the other files were found for the index.
    const others = isAlone ? readings : this.indexed;
    return {
      isAlone, isUnsure: lacksText(document, file), kinds: document.lines.get(file) ?? [], code: new Set(own.flatMap((one) => codeLinesOf(one, file))),
      unresolved: new Set(document.events.flatMap((event) => (event.type === 'include' && event.outcome === 'missing' && event.place.file === file ? [event.place.line] : []))),
      pathTo: (other) => paths.get(other) ?? null,
      *readingsInSteps(other) {
        const found = other === file ? own : (yield* others.ownInSteps(other, null, MAY_NAME)).readings;
        return new Map(found.flatMap(({ lines, reading }) => [...lines].map((line) => [line, reading] as const)));
      },
    };
  }

  /**
   * Finds where something can be shown, as far as the format decides that.
   *
   * @param conditions - What the conditions around it ask for.
   * @returns The page, the PDF, both or neither.
   */
  formatsFor(conditions: ConditionAnswers): readonly Format[] {
    const asked = [...conditions].filter(([name]) => FORMAT_NAME.test(name));
    if (asked.length === 0) return FORMATS;
    const starts = (this.starts ??= { page: this.startOfBook, pdf: readStructure('', { file: this.root, attributes: renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, this.project.renderOptions) }).attributes });
    return FORMATS.filter((format) => asked.every(([name, answer]) => {
      const value = starts[format].get(name.toLowerCase());
      return typeof answer === 'string' ? value === answer : (value !== undefined) === answer;
    }));
  }

  /**
   * Finds what the target of an image comes to, with the values and the folder that its place has.
   *
   * @param text - The file with its text.
   * @param macro - The image, or one that somebody could write there.
   * @returns The target with its attributes replaced, and the folder it is looked for in. Where no image can be shown, as
   *   in a listing, they are those that the attributes at the top of the file give.
   */
  *imageInSteps({ file, content }: OpenText, { at, target, isInline }: MacroInText): Generator<void, PlacedImage> {
    const { until } = this.placeOf(file);
    const readings = this.upTo(file, content);
    const imageAt = function* (one: DocumentReadings, from: number): Generator<void, PlacedImage | null> {
      const uses = yield* one.usesOfLinesInSteps({ files: [file], kinds: IMAGES }, until);
      const { name = '', targets: [shown] = [name], folders: { html: [folder] } = NO_FOLDER } = uses.get(file)?.find(({ place }) => place.from === from) ?? {};
      return folder === undefined ? null : { target: shown, folder };
    };
    const written = yield* imageAt(readings, at + (isInline ? INLINE_IMAGE : BLOCK_IMAGE).length);
    if (written !== null) return written;
    // A comment shows no image either, but one that starts a block of its own there does.
    for (const macro of isInline ? [INLINE_IMAGE, `\n\n${BLOCK_IMAGE}`] : [`\n\n${BLOCK_IMAGE}`]) {
      const above = content.slice(0, at) + macro;
      const [text, options] = this.sourceOf(file, `${above}${target}[]${macro === INLINE_IMAGE ? ' ' : '\n\n'}${content.slice(at)}`);
      const image = yield* imageAt(new DocumentReadings(text, options, readings), above.length);
      if (image !== null) return image;
    }
    const attributes = this.startOf(file)?.parser ?? readings.headerAttributes();
    return { target: substitutePathAttributes(target, attributes), folder: attributes.get('imagesdir') ?? '' };
  }

  /**
   * Finds what an include on a line names.
   *
   * @param text - The file with its text.
   * @param line - The number of the line.
   * @returns The target with its attributes replaced, or null for a line that includes nothing.
   */
  *includeTargetInSteps({ file, content }: OpenText, line: number): Generator<void, string | null> {
    const { readings } = yield* this.upTo(file, content).ownInSteps(file, this.placeOf(file).until);
    const own = readings.findLast(({ lines }) => lines.has(line));
    const include = own?.reading.events.find((event) => event.type === 'include' && event.place.file === file && event.place.line === line);
    return include?.type === 'include' ? include.target : null;
  }

  /**
   * Gets ready what a PDF of the book is made with.
   *
   * @param text - The open file as it is now; the book as it was indexed without it.
   * @returns What the PDF shows of the files of the project. Between two steps something else may run.
   */
  *pdfInSteps(text?: OpenText): Generator<void, PdfDocument> {
    const { page, pdf } = yield* this.filesByFormatInSteps();
    if (text !== undefined) yield* this.with(text.file, text.content).readInSteps(new Map(), true);
    const readings = text === undefined ? this.indexedPdf : this.pdfReadings(...this.bookWith(text.file, text.content));
    const inPdf = text === undefined ? pdf : yield* this.filesIn(readings);
    return yield* pdfDocumentOf(readings, inPdf, page, (file) => this.project.pathOf(file));
  }

  /** What holds at the end of the header in the PDF of the book, which takes no more than the header to find. */
  get pdfHeader(): ReadonlyMap<string, string> {
    const [content, options] = this.bookWith(this.root, this.textOf(this.root));
    return headerInPdf(content, this.optionsOfPdf(options));
  }

  private optionsOfPdf({ file, resolveInclude }: BookOptions): ReadOptions {
    return { file, resolveInclude, attributes: renderGatingAttributes(PDF_RENDER_INTRINSIC_ATTRIBUTES, this.project.renderOptions) };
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
    return inOneGo(readings.idsOfInSteps(readings.read(own?.reading.answers ?? new Map(), true))).symbols;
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
   * @param isInPdf - Whether those of the PDF are asked for.
   * @returns The titles with the files and lines they stand on, or null where the book does not have the file.
   */
  outline(file: string, content: string, isInPdf = false): SectionOutlineEntry[] | null {
    const { page, pdf } = this.filesByFormat;
    const onPage = this.with(file, content);
    // Where the two have only other texts, the PDF has the titles of the page, and need not be read for them.
    const isOther = isInPdf && (pdf !== page || !onPage.hasSameFilesFor(differsByRender, this.indexed));
    const book = isOther ? this.pdfReadings(...this.bookWith(file, content)) : onPage;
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
    return this.store.readingsOf(this.placeOf(file).isAlone ? 'open' : 'book', ...this.sourceOf(file, content), file);
  }

  /** The same for one who asks for nothing behind the file, so that those of the whole book still know what is below it. */
  private upTo(file: string, content: string): DocumentReadings {
    return this.placeOf(file).isAlone || file === this.root ? this.around(file, content) : this.store.readingsOf('open', ...this.bookWith(file, content), file);
  }

  /** The text these have, and what it is read with. */
  private sourceOf(file: string, content: string): [string, BookOptions] {
    return this.placeOf(file).isAlone ? [content, this.optionsFor(file)] : this.bookWith(file, content);
  }

  /** The text of the book and what it is read with, where one of its files has another text than the indexed one. */
  private bookWith(file: string, content: string): [string, BookOptions] {
    const options = readOptionsFor(this.project, this.root, { book: this.start, views: null, levelOffset: null });
    if (file === this.root) return [content, options];
    const resolveInclude: ReadOptions['resolveInclude'] = (...question) => {
      const answer = options.resolveInclude(...question);
      return typeof answer === 'object' && answer.file === file ? { file, content } : answer;
    };
    return [this.textOf(this.root), { ...options, resolveInclude }];
  }

  /** The readings of the book for its PDF: those of the page, unless the book looks for something in which the two differ. */
  private pdfReadings(content: string, options: BookOptions): DocumentReadings {
    const page = this.store.readingsOf('book', content, options);
    if (page.looksFor(differsByRender)) return this.store.readingsOf('pdf', content, this.optionsOfPdf(options));
    this.store.forget('pdf');
    return page;
  }

  /** The files of a document that the project has, with those whose text nobody has read yet. */
  private *filesIn(readings: DocumentReadings): Generator<void, FilesOfReading> {
    const fileOf = ({ place, target }: IncludeEvent): string | null => this.project.resolveInclude(place.file, target);
    const reading = yield* readings.readInSteps(new Map(), true);
    const found = filesOf(reading, readings.options.file, fileOf);
    const files = new Set(found.files);
    // The preview follows the includes in a file that is no AsciiDoc, as in `notes.md`. Asciidoctor takes them for text.
    const followed = new Set<string>();
    const readingsToFollow = [reading];
    for (const { events } of readingsToFollow) {
      for (const event of events) {
        if (event.type !== 'include' || event.file === null || event.outcome !== 'read' || holdsDirectives(event.target) || found.examples.has(event.file) || followed.has(event.file)) continue;
        const { file } = event;
        followed.add(file);
        const text = this.textOf(file);
        if (!text.includes('include::')) continue;
        const { resolveInclude, ...options } = this.optionsFor(file, yield* this.startOfInSteps(file));
        const inside = yield* new DocumentReadings(text, {
          ...options,
          // What a file has that is followed by itself, or was read already, is known without it.
          resolveInclude: (...question) => {
            const answer = resolveInclude(...question);
            return typeof answer === 'object' && (files.has(answer.file) || !holdsDirectives(question[0])) ? { ...answer, content: '' } : answer;
          },
        }).readInSteps(new Map(), true);
        for (const one of filesOf(inside, file, fileOf).files) files.add(one);
        readingsToFollow.push(inside);
      }
    }
    return { ...found, files: [...files] };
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
    if (own === undefined || (this.isExample(own.reading, file) && titles.length === 0) || lacksText(own.reading, file)) return { isAlone: true, until: null };
    const times = includesOf(book.read(new Map(), true), file).length;
    // Only a condition behind the last place can bring the file where it has a title.
    const isBehind = titles.some(({ heading: { place } }) => (place.repeat ?? 0) >= times);
    return { isAlone: false, until: times === 0 || isBehind ? null : { file, times } };
  }

  /** Whether a reading only shows a file as it is written, between two fences of a file around it. */
  private isExample(reading: Reading, file: string): boolean {
    const { examples } = reading.answers.size === 0 ? this.filesByFormat.page : filesOf(reading, this.root);
    return examples.has(file);
  }
}
