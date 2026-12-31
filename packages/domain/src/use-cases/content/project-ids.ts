import {
  DocumentReadings,
  FileLines,
  idsOfFileInSteps,
  onlyUses,
  PDF_RENDER_INTRINSIC_ATTRIBUTES,
  readIdsInSteps,
  readsAsUri,
  RENDER_INTRINSIC_ATTRIBUTES,
  renderGatingAttributes,
  setextTitleLevel,
  type DocumentIds,
  type FileIds,
  type FoundUse,
  type Reading,
  type ReadOptions,
  type UseQuestion,
  type UsesByFile,
} from '@asciidocollab/asciidoc-core';
import type { FileNode } from '../../entities/file-node';
import type { ProjectRepository } from '../../ports/project/project.repository';
import type { ProjectRenderConfigRepository } from '../../ports/project/project-render-config.repository';
import type { TextEdit } from '../../text/carry-over';
import { isAsciiDocumentFileName } from '../../value-objects/files/asciidoc-file-name';
import { isBinaryFormatPath } from '../../value-objects/files/project-file-kind';
import { resolveSandboxedPath } from '../../value-objects/files/sandboxed-path';
import type { ProjectId } from '../../value-objects/ids/project-id';
import { resolveFileContents, type LiveContentDeps, type ScannedFile } from './live-content';
import { projectRenderOptions, type RenderAttributesOf } from './project-render-options';
import { applyEdits } from './rewrite-file';
import { inTurns } from './turns';
import { namesByEnds } from './names-by-ends';
import { openQuestion, type OpenQuestion, type ProjectQuestion } from './project-question';

/** What no entry of a document changes in the preview. */
const LOCKED: ReadonlySet<string> = new Set(['showtitle']);

/** Finds what can be the title of a document. */
const DOCUMENT_TITLE = /^(?:[=#][ \t]|=+[ \t]*$)/m;

/**
 * How many lines and uses a file may have, and those together that one document includes: all are in memory at the same
 * time. A book of 2,000 files with a use in every paragraph has 1.2 million.
 */
const MOST_IN_DOCUMENT = 1_250_000;

/** Whether a text has more of them. No text has more than characters. */
const isTooLong = (content: string | null): boolean => content !== null && content.length > MOST_IN_DOCUMENT && (content.match(/[\n{]/g)?.length ?? 0) > MOST_IN_DOCUMENT;

/**
 * How many lines are read for one request. A large book stays far below it, as of plain text that others include most is
 * left out. Above it a file is read without what it includes.
 */
const MOST_LINES = 4_000_000;

/** A file of a project with its text. */
export interface ScannedDocument {
  /** The id of its node, by which all else here names it. */
  readonly fileId: string;
  /** Where the includes look for it, without a slash in front. */
  readonly path: string;
  /** Null for a file nobody has read. */
  readonly content: string | null;
}

/** The two things a document is made into. */
export type Render = 'html' | 'pdf';

/** What each of them sets before a document. */
const SET_BY_RENDER: Readonly<Record<Render, ReadonlyMap<string, string>>> = { html: RENDER_INTRINSIC_ATTRIBUTES, pdf: PDF_RENDER_INTRINSIC_ATTRIBUTES };

/** What the preview says in addition: it puts no page around a document, and shows its title. */
const SET_BY_PREVIEW: ReadonlyArray<readonly [string, string]> = [['embedded', ''], ['showtitle', '']];

/** A document as one render has it. */
export interface Page {
  /** What was read of it. */
  readonly reading: Reading;
  /** Those it is one of. */
  readonly readings: DocumentReadings;
}

/** The main document, of which only that is kept which somebody asks for. */
interface Book extends Page {
  /** What it uses in every setting, once somebody has asked. */
  uses: Promise<UsesByFile> | null;
  /** The same for its ids. */
  ids: Promise<DocumentIds> | null;
  /** These by file. */
  idsOf: ((file: string) => FileIds) | null;
}

/** A file that is read by itself. */
interface Alone {
  readonly readings: DocumentReadings;
  /** Whether what it includes was left out, as too much was read already. */
  readonly isCut: boolean;
}

/** What versions of a project with other texts take over from each other. */
interface Kept {
  book: DocumentReadings | null;
  /** The file that was read by itself last. */
  alone: Alone | null;
  /** The lines of the files that others include. */
  readonly included: FileLines;
  /** The files that are too long to read and that an include has asked for. */
  readonly missed: Set<string>;
}

/** What was read for a request. */
interface Work {
  /** How many lines there may be. */
  readonly most: number;
  lines: number;
  isComplete: boolean;
}

/** Starts to count. */
const newWork = (most = MOST_LINES): Work => ({ most, lines: 0, isComplete: true });

/** The uses in the book and in the file by itself, each place once. An image keeps the folders it has in the book. */
function together(inBook: readonly FoundUse[], alone: readonly FoundUse[]): readonly FoundUse[] {
  if (inBook.length === 0) return alone;
  const found = new Map(inBook.map((use) => [`${use.kind} ${use.place.from}`, use]));
  for (const use of alone) {
    const key = `${use.kind} ${use.place.from}`;
    const before = found.get(key);
    if (before === undefined) found.set(key, use);
    else if (use.folders !== undefined && !before.folders?.html.size && !before.folders?.pdf.size) found.set(key, { ...before, folders: use.folders, ...(use.isUnsure && { isUnsure: true }) });
  }
  return [...found.values()].toSorted((one, other) => one.place.from - other.place.from);
}

/** Divides the ids of a document by the files they stand in. */
function byFile({ symbols, references }: FileIds): (file: string) => FileIds {
  const symbolsOf = Map.groupBy(symbols, ({ fileId }) => fileId);
  const referencesOf = Map.groupBy(references, ({ fileId }) => fileId);
  return (file) => ({ symbols: symbolsOf.get(file) ?? [], references: referencesOf.get(file) ?? [] });
}

/** Marks the images below the first include, whose folder is not known where that was left out. */
function withUnsureImages(uses: readonly FoundUse[]): readonly FoundUse[] {
  const first = uses.find(({ kind }) => kind === 'include')?.line ?? Infinity;
  return uses.map((use) => (use.kind === 'image' && use.line > first ? { ...use, isUnsure: true } : use));
}

/**
 * Finds what the files of a project define and use, as Asciidoctor does with any setting of the conditions: in the main
 * document, and in each file by itself.
 */
export class ProjectIds {
  private readonly texts: ReadonlyMap<string, string | null>;
  private readonly paths: ReadonlyMap<string, string>;
  private readonly fileAt: ReadonlyMap<string, string>;
  /** Those that are no AsciiDoc documents. */
  private readonly otherFiles: ReadonlySet<string>;
  private readonly nextTurn = inTurns();
  private readonly kept: Kept;
  private book: Promise<Book | null> | null = null;
  /** By each file that was read by itself, those it includes. */
  private readonly includedBy = new Map<string, ReadonlySet<string>>();
  private readonly inOthers = new Map<string, readonly FoundUse[]>();
  /** The files that are too long to read. */
  private readonly tooLong: ReadonlySet<string>;
  private opened: Promise<OpenQuestion> | null = null;
  /** Whether a file that is no document can have an answer about uses, or is too long to say. */
  private areOthersAsked = false;
  /** By file, what was found in it for the question. Asked again, it has no place left to look for. */
  private readonly foundUses = new Map<string, readonly FoundUse[]>();
  private readonly foundIds = new Map<string, FileIds>();

  /**
   * @param documents - Every AsciiDoc document of the project with its text.
   * @param mainFileId - The main file, or null when none is set.
   * @param renderOptions - The attributes the project sets for its documents.
   * @param question - What somebody wants to know.
   * @param others - Its other files, each with its text if a document includes it.
   * @param before - The project with other texts, whose readings are used again.
   * @param work - What was read for the request so far.
   */
  constructor(
    readonly documents: readonly ScannedDocument[],
    readonly mainFileId: string | null,
    readonly renderOptions: ReadonlyMap<string, string>,
    private readonly question: ProjectQuestion,
    private readonly others: readonly ScannedDocument[] = [],
    before: ProjectIds | null = null,
    private readonly work: Work = newWork(),
  ) {
    const files = [...documents, ...others];
    this.tooLong = new Set(files.filter(({ content }) => isTooLong(content)).map(({ fileId }) => fileId));
    this.texts = new Map(files.map(({ fileId, content }) => [fileId, this.tooLong.has(fileId) ? null : content]));
    this.paths = before?.paths ?? new Map(files.map(({ fileId, path }) => [fileId, path]));
    this.fileAt = before?.fileAt ?? new Map(files.map(({ fileId, path }) => [path, fileId]));
    this.otherFiles = before?.otherFiles ?? new Set(others.map(({ fileId }) => fileId));
    this.kept = before?.kept ?? { book: null, alone: null, included: new FileLines(), missed: new Set() };
  }

  /**
   * The files that are too long to read, in which nothing is found: documents, and others as soon as an include has asked
   * for one.
   */
  get unread(): ReadonlySet<string> {
    return new Set([...this.tooLong].filter((file) => !this.otherFiles.has(file) || this.kept.missed.has(file)));
  }

  /** Whether all was read. Otherwise the project is so large that some includes were left out, or a whole file. */
  get isComplete(): boolean {
    return this.work.isComplete && this.unread.size === 0;
  }

  /** What the files that are no AsciiDoc documents use where one of the documents that were asked for includes them. */
  get usesInOthers(): ReadonlyMap<string, readonly FoundUse[]> {
    return this.inOthers;
  }

  /**
   * Where a file is.
   *
   * @param fileId - One of the files.
   * @returns Its path in the project.
   */
  pathOf(fileId: string): string {
    return this.paths.get(fileId) ?? '';
  }

  /**
   * Finds the titles, anchors and cross references in one file, with pauses for others on the way.
   *
   * @param fileId - One of the documents.
   * @returns Each place once.
   */
  async idsIn(fileId: string): Promise<FileIds> {
    await this.nextTurn();
    const book = await this.openBook();
    const { ids: questions } = await this.open();
    if (book !== null) book.ids ??= this.takeSteps(book.readings, readIdsInSteps(book.readings, questions ?? undefined));
    const inBook = (await book?.ids) ?? null;
    if (book !== null && inBook !== null) book.idsOf ??= byFile(inBook);
    const before = this.foundIds.get(fileId);
    if (before !== undefined) return before;
    if (questions?.every(({ left, titles }) => !left.has(fileId) && !titles.has(fileId)) === true) return book?.idsOf?.(fileId) ?? { symbols: [], references: [] };
    const { readings } = await this.openAlone(fileId);
    const content = this.textOf(fileId);
    const levelOffset = book?.reading.levelOffsets.get(fileId) ?? 0;
    // Without the offset of the book such a file has another title, and so another header.
    const isOther = levelOffset < 0 || (levelOffset > 0 && DOCUMENT_TITLE.test(content));
    // Nothing is struck out for what this finds in the files that this one includes, as it is not taken from here.
    const own = isOther ? await this.read(content, { ...readings.options, attributes: this.startOf(fileId, book, null) }, (other) => readIdsInSteps(other)) : null;
    const all = inBook && own ? { ...inBook, symbols: [...inBook.symbols, ...own.symbols], references: [...inBook.references, ...own.references] } : inBook;
    const chapter = new DocumentReadings(content, { ...readings.options, start: 'chapter' });
    const ids = await this.takeSteps(readings, idsOfFileInSteps(readings, () => chapter, all, questions ?? undefined));
    this.count(chapter, 0);
    if (questions !== null) this.foundIds.set(fileId, ids);
    return ids;
  }

  /**
   * Finds what a file defines and uses besides ids: attributes, images and other files. Others have their turn on the way.
   *
   * @param fileId - One of the documents.
   * @returns Each place once, by its order in the file.
   */
  async usesIn(fileId: string): Promise<readonly FoundUse[]> {
    await this.nextTurn();
    const book = await this.openBook();
    const { uses: question } = await this.open();
    if (book !== null) book.uses ??= this.readUses(book.readings, question);
    const usesInBook = await book?.uses;
    const inBook = usesInBook?.get(fileId) ?? [];
    const before = this.foundUses.get(fileId);
    if (before !== undefined) return before;
    if (book !== null && fileId === this.mainFileId) return inBook;
    // A document can include a text file with an answer.
    if (!question.left.has(fileId) && !(this.areOthersAsked && this.textOf(fileId).includes('include::'))) return inBook;
    const { readings, isCut } = await this.openAlone(fileId);
    // The book may leave the file out for its limits, and what it has in effect there is not known.
    const isMissed = book !== null && book.reading.isLimited && !book.reading.lines.has(fileId);
    // Its images are uncertain from the first include on, so that all includes have to be found.
    const uses = await this.readUses(readings, isCut || isMissed ? null : question, (file) => file === fileId || this.otherFiles.has(file));
    const alone = uses.get(fileId) ?? [];
    const found = together(inBook, isCut || isMissed ? withUnsureImages(alone) : alone);
    this.foundUses.set(fileId, found);
    return found;
  }

  /**
   * Reads what a render makes of the main document, or of a file by itself that is no part of it. Nothing of it stays here.
   *
   * @param fileId - The main document or another one.
   * @param render - Which of the two.
   * @param keep - Takes out of each part of it what is not needed.
   * @returns The document, as it is with the attributes of the project.
   */
  pageOf(fileId: string, render: Render, keep: ReadOptions['keep']): Promise<Page> {
    const inRender = render === 'html' ? { attributes: this.startOf(fileId, null) } : { attributes: renderGatingAttributes(SET_BY_RENDER.pdf, this.renderOptions), locked: new Set<string>() };
    if (this.work.lines >= this.work.most) this.work.isComplete = false;
    const options = { ...this.optionsFor(fileId, fileId === this.mainFileId ? undefined : this.kept.included), ...inRender, keep };
    return this.pageIn(new DocumentReadings(this.textOf(fileId), options));
  }

  /** The main document as it is with the attributes of the project, or null without one. */
  async bookPage(): Promise<Page | null> {
    const book = await this.openBook();
    return book && { reading: book.reading, readings: book.readings };
  }

  /** Lets go of all that was read. What is asked for next is read again. */
  letGo(): void {
    this.book = null;
    this.kept.book = null;
    this.kept.alone = null;
  }

  /**
   * Finds the documents on which a change of some files can be seen.
   *
   * @param changed - The files, each of which was asked for its uses before.
   * @returns The main document if it has one of them, and each file that is no part of it and is one of them or includes one.
   */
  async documentsWith(changed: ReadonlySet<string>): Promise<readonly string[]> {
    const book = await this.openBook();
    const inBook = new Set(book?.reading.lines.keys());
    for (const { fileId, content } of changed.size === 0 ? [] : this.documents) {
      // One without an answer of its own was not read so far.
      if (inBook.has(fileId) || changed.has(fileId) || this.includedBy.has(fileId) || content?.includes('include::') !== true) continue;
      const { readings } = await this.openAlone(fileId);
      await this.pageIn(readings);
      this.includedBy.set(fileId, new Set(readings.texts.keys()));
    }
    const isIn = (files: Iterable<string>): boolean => [...files].some((file) => changed.has(file));
    const alone = this.documents.filter(({ fileId }) => !inBook.has(fileId) && (changed.has(fileId) || isIn(this.includedBy.get(fileId) ?? []))).map(({ fileId }) => fileId);
    return this.mainFileId !== null && isIn(inBook) ? [this.mainFileId, ...alone] : alone;
  }

  /**
   * Takes another text for a file into which somebody types. What is read of it counts by itself, so that it leaves enough
   * for the other files.
   *
   * @param fileId - Whose text it is.
   * @param content - Its text by now.
   * @returns The project with that text.
   */
  with(fileId: string, content: string): ProjectIds {
    return this.texts.get(fileId) === content ? this : this.withTexts(new Map([[fileId, content]]), this.work.most);
  }

  /**
   * Takes other texts for some files. What is read of them counts by itself.
   *
   * @param texts - The texts by file.
   * @param most - How many lines may be read.
   * @returns The project with these texts.
   */
  withTexts(texts: ReadonlyMap<string, string>, most?: number): ProjectIds {
    const documents = this.documents.map((document) => ({ ...document, content: texts.get(document.fileId) ?? document.content }));
    return new ProjectIds(documents, this.mainFileId, this.renderOptions, this.question, this.others, this, newWork(most));
  }

  /**
   * Makes the line below a title as long as the title is after some edits, where it would be no title any more otherwise.
   * Others have their turn on the way.
   *
   * @param fileId - Whose text the edits are for.
   * @param edits - The edits of its text.
   * @returns The same edits, but one for a title and the line below it together where that line has to change.
   */
  async withUnderlines(fileId: string, edits: readonly TextEdit[]): Promise<readonly TextEdit[]> {
    const content = this.textOf(fileId);
    const lines = content.split('\n');
    const longer = new Map<number, TextEdit>();
    const inOrder = edits.toSorted((one, other) => one.from - other.from);
    let next = 0;
    let from = 0;
    for (const [index, line] of lines.entries()) {
      const start = from;
      from += line.length + 1;
      const underline = lines[index + 1] ?? '';
      if (setextTitleLevel(line, underline) === null) continue;
      while (next < inOrder.length && inOrder[next].from < start) next++;
      const inTitle: TextEdit[] = [];
      for (; next < inOrder.length && inOrder[next].from < from; next++) if (inOrder[next].to < from) inTitle.push(inOrder[next]);
      const title = applyEdits(line, inTitle.map((edit) => ({ ...edit, from: edit.from - start, to: edit.to - start })));
      if (inTitle.length === 0 || setextTitleLevel(title, underline) !== null) continue;
      longer.set(index + 1, { from: start, to: from + underline.length, insert: `${title}\n${underline[0].repeat(title.trimEnd().length)}` });
    }
    if (longer.size === 0) return edits;
    const { readings } = await this.openAlone(fileId);
    const own = await this.takeSteps(readings, readings.ownInSteps(fileId));
    const titles = own.readings.flatMap(({ headings }) => headings.flatMap(({ heading }) => (heading.isUnderlined ? (longer.get(heading.place.line) ?? []) : [])));
    const places = titles.toSorted((one, other) => one.from - other.from);
    const replaced = new Set<TextEdit>();
    let last = -1;
    for (const edit of inOrder) {
      // Of those that start before it, the last one reaches the farthest.
      while (last + 1 < places.length && places[last + 1].from <= edit.from) last++;
      if (last >= 0 && edit.to <= places[last].to) replaced.add(edit);
    }
    return [...titles, ...edits.filter((edit) => !replaced.has(edit))];
  }

  /** The places where the question of this request has no answer so far. */
  private open(): Promise<OpenQuestion> {
    this.opened ??= this.ask();
    return this.opened;
  }

  private async ask(): Promise<OpenQuestion> {
    const open = await openQuestion(this.question, this.texts, this.mainFileId, this.nextTurn);
    this.areOthersAsked = this.others.some(({ fileId }) => open.uses.left.has(fileId) || this.tooLong.has(fileId));
    return open;
  }

  private textOf(fileId: string): string {
    return this.texts.get(fileId) ?? '';
  }

  private openBook(): Promise<Book | null> {
    this.book ??= this.readBook();
    return this.book;
  }

  private async readBook(): Promise<Book | null> {
    const content = this.texts.get(this.mainFileId ?? '') ?? null;
    if (this.mainFileId === null || content === null) return null;
    const readings = new DocumentReadings(content, { ...this.optionsFor(this.mainFileId), ...(this.question.keepOfBook && { keep: this.question.keepOfBook }), attributes: this.startOf(this.mainFileId, null) }, this.kept.book);
    this.kept.book = readings;
    return { ...(await this.pageIn(readings)), uses: null, ids: null, idsOf: null };
  }

  /** Gets the readings of a file by itself, as the preview shows it: with what is in effect where the main document includes it. */
  private async openAlone(fileId: string): Promise<Alone> {
    const book = await this.openBook();
    const { alone, included } = this.kept;
    const content = this.textOf(fileId);
    const start = book?.readings.startOf(fileId) ?? null;
    const whole: ReadOptions = { ...this.optionsFor(fileId, included), attributes: this.startOf(fileId, book), ...(start !== null && { startInText: start }) };
    const optionsOf = (isCut: boolean): ReadOptions => (isCut ? { ...whole, resolveInclude: () => 'unavailable' } : whole);
    const isCut = this.work.lines >= this.work.most && content.includes('include::');
    // What was read of it before the limit was reached is still good.
    if (alone !== null && (isCut || !alone.isCut) && alone.readings.goOnWith(content, optionsOf(alone.isCut))) return alone;
    if (isCut) this.work.isComplete = false;
    this.kept.alone = { readings: new DocumentReadings(content, optionsOf(isCut), alone?.readings), isCut };
    return this.kept.alone;
  }

  private async pageIn(readings: DocumentReadings): Promise<Page> {
    const reading = await this.takeSteps(readings, readings.readInSteps(new Map(), true));
    if (reading.isLimited) this.work.isComplete = false;
    return { reading, readings };
  }

  private async readUses(readings: DocumentReadings, question: UseQuestion | null, isWanted?: (file: string) => boolean): Promise<UsesByFile> {
    await this.pageIn(readings);
    const uses = await this.takeSteps(readings, readings.usesInEverySettingInSteps(isWanted, question ?? undefined));
    this.includedBy.set(readings.options.file, new Set(readings.texts.keys()));
    // Another document can have told of other places in it.
    for (const [fileId, found] of uses) if (this.otherFiles.has(fileId)) this.inOthers.set(fileId, together(this.inOthers.get(fileId) ?? [], found));
    return uses;
  }

  private read<Result>(content: string, options: ReadOptions, take: (readings: DocumentReadings) => Generator<void, Result>): Promise<Result> {
    const readings = new DocumentReadings(content, options);
    return this.takeSteps(readings, take(readings));
  }

  private count(readings: DocumentReadings, before: number): void {
    this.work.lines += readings.linesRead - before;
  }

  /** Does some work with a look between two of its steps at whether others should have their turn. */
  private async takeSteps<Result>(readings: DocumentReadings, steps: Generator<unknown, Result>): Promise<Result> {
    const before = readings.linesRead;
    let step = steps.next();
    for (; step.done !== true; step = steps.next()) await this.nextTurn();
    this.count(readings, before);
    await this.nextTurn();
    return step.value;
  }

  /** The attributes a file starts with in the preview: those of the book where that includes it, but for another level offset. */
  private startOf(fileId: string, book: Book | null, levelOffset = book?.reading.levelOffsets.get(fileId) ?? null): ReadonlyMap<string, string> {
    const inBook = book?.readings.startOf(fileId)?.parser;
    const start = new Map([...(inBook ?? renderGatingAttributes(SET_BY_RENDER.html, this.renderOptions)), ...SET_BY_PREVIEW]);
    if (inBook === undefined) return start;
    start.delete('leveloffset');
    return levelOffset === null ? start : start.set('leveloffset', String(levelOffset));
  }

  /** What each document is read with. */
  private optionsFor(fileId: string, onlyEffects?: FileLines): ReadOptions {
    return {
      file: fileId,
      locked: LOCKED,
      keep: onlyUses,
      mostTaken: MOST_IN_DOCUMENT,
      ...(onlyEffects && { onlyEffects }),
      resolveInclude: (target, from, open) => {
        const path = readsAsUri(target) ? null : resolveSandboxedPath(this.pathOf(from), target);
        const file = path?.ok === true ? this.fileAt.get(path.path) : undefined;
        // No file is included within itself.
        if (file === undefined || open.has(file)) return 'missing';
        const content = this.texts.get(file) ?? null;
        if (this.tooLong.has(file)) this.kept.missed.add(file);
        return content === null ? 'unavailable' : { file, content };
      },
    };
  }
}

/** Where the files of a project and its settings are. Without the repositories it has no main file and no options. */
export interface ProjectScanDeps extends LiveContentDeps {
  /** Knows the main file. */
  projectRepo?: Pick<ProjectRepository, 'findById'>;
  /** Has what the project sets for its documents. */
  renderConfigRepo?: Pick<ProjectRenderConfigRepository, 'findByProjectId'>;
  /** Turns that into attributes. */
  renderAttributes?: RenderAttributesOf;
}

/**
 * Reads all AsciiDoc documents of a project as they are now.
 *
 * @param deps - Where the texts and the settings are.
 * @param projectId - Whose documents to read.
 * @param nodes - All its files and folders.
 * @param question - What somebody wants to know of them.
 * @param previousPaths - Where files were for which the texts name them, by where they are now.
 * @returns Those that have a text, in the same order, and what finds the names in them.
 */
export async function scanProject(deps: ProjectScanDeps, projectId: ProjectId, nodes: readonly FileNode[], question: ProjectQuestion, previousPaths: ReadonlyMap<string, string> = new Map()): Promise<{ scanned: ScannedFile[]; projectIds: ProjectIds }> {
  const documentOf = ({ id, path: { value } }: FileNode, content: string | null): ScannedDocument => {
    const path = value.replace(/^\/+/, '');
    return { fileId: id.value, path: previousPaths.get(path) ?? path, content };
  };
  const files = Map.groupBy(nodes.filter(({ type }) => type.value === 'file'), ({ name }) => (isAsciiDocumentFileName(name) ? 'documents' : 'others'));
  const scanned = await resolveFileContents(deps, projectId, files.get('documents') ?? []);
  // An include can also stand within a condition or a table cell. Of a name with attributes in it only what stands around these is known.
  const included = new Set(scanned.flatMap(({ content }) => [...content.matchAll(/include::([^\n[]*)/g)].map(([, target]) => target.slice(target.lastIndexOf('/') + 1))));
  const isMeant = namesByEnds([...included].flatMap((name) => (name.includes('{') ? [[name.slice(0, name.indexOf('{')), name.slice(name.lastIndexOf('}') + 1)] as const] : [])));
  const others = files.get('others') ?? [];
  const nextTurn = inTurns();
  const asked: FileNode[] = [];
  for (const node of others) {
    if (!isBinaryFormatPath(node.name) && (included.has(node.name) || isMeant(node.name))) asked.push(node);
    await nextTurn();
  }
  const read = await resolveFileContents(deps, projectId, asked);
  const texts = new Map(read.map(({ node, content }) => [node, content]));
  const project = await deps.projectRepo?.findById(projectId);
  const projectIds = new ProjectIds(
    scanned.map(({ node, content }) => documentOf(node, content)),
    project?.mainFileNodeId?.value ?? null,
    await projectRenderOptions(deps.renderConfigRepo, deps.renderAttributes, projectId),
    question,
    others.map((node) => documentOf(node, texts.get(node) ?? null)),
  );
  return { scanned, projectIds };
}
