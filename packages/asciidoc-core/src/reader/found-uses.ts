import { PDF_RENDER_INTRINSIC_ATTRIBUTES } from '../render-intrinsics';
import { isComparison, NO_ANSWERS, type ConditionAnswers } from './conditions';
import { takeEverySetting, type SettingSource } from './every-setting';
import type { Reading } from './read-options';
import { keyOf, kindsIn } from './read-structure';
import { textIn, ReadingUses } from './reading-uses';
import { linesOf, type SourceLine } from './source-line';
import { inParts, LINES_IN_STEP, Pace } from './steps';
import type { LineKind } from './structure';
import { type FoundUse, type UsesByFile, type Folders, NO_FOLDERS, UseCollector, type UseQuestion } from './use-collector';
import { usesWritten } from './uses-written';

/** The names a render sets for its format. */
const FORMAT = /^(?:backend|basebackend|filetype)(?:-|$)/;
const COMPARES_FORMAT = /\{(?:backend|basebackend|filetype)[-}]/i;

const NO_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

/** Adds what lines of a file use that no reading shows. */
function addWritten(collector: UseCollector, lines: readonly SourceLine[], file: string): void {
  for (const line of lines) {
    for (const use of usesWritten(line, file)) collector.add(use);
  }
}

/** What a PDF says of its format. */
const PDF_FORMAT: ConditionAnswers = new Map([...PDF_RENDER_INTRINSIC_ATTRIBUTES].filter(([name]) => FORMAT.test(name)));

/** The two things a document is made into, as far as its answers say anything of the format. */
interface AnswersOfRenders {
  readonly html: ConditionAnswers;
  readonly pdf: ConditionAnswers;
}

const isOfFormat = (name: string): boolean => (isComparison(name) ? COMPARES_FORMAT : FORMAT).test(name);

/**
 * What to tell a document for the page and for the PDF, where some answers are not true of the page it is read for. Such
 * answers may be true of neither, as those that name both formats: no image is looked for in the folder it would have then.
 *
 * @returns Null where the answers are true of the page.
 */
function answersOfRenders(answers: ConditionAnswers, attributes: ReadonlyMap<string, string>): AnswersOfRenders | null {
  const isTrue = (name: string, answer: boolean | string): boolean => !isComparison(name) && answer === attributes.has(name);
  const areTrue = [...answers].every(([name, answer]) => !isOfFormat(name) || isTrue(name, answer));
  if (!attributes.has('backend-html5') || areTrue) return null;
  const html = new Map([...answers].filter(([name]) => !isOfFormat(name)));
  const names = [...attributes.keys(), ...answers.keys()].filter((name) => FORMAT.test(name));
  return { html, pdf: new Map([...html, ...names.map((name) => [name, false] as const), ...PDF_FORMAT]) };
}

/** The readings of a document in every setting, and the texts of its files. */
export interface UseSource extends SettingSource {
  /** The name of the document. */
  readonly file: string;
  /** What the render sets before it. */
  readonly attributes?: ReadonlyMap<string, string>;
  /** What its conditions are told as it is. */
  readonly answers?: ConditionAnswers;
  /** The text of every file that was read, by its name. */
  readonly texts: ReadonlyMap<string, string>;
  /**
   * Whether somebody asks for the uses in a file; for those in all files without it.
   *
   * @param file - One that the document includes, or itself.
   */
  readonly isWanted?: (file: string) => boolean;
  /** Which uses are looked for; all without it. */
  readonly question?: UseQuestion;
}

/**
 * Whether another setting may read a file that is not read in this one, or whether not all of this one is known.
 *
 * @param reading - The document as it is.
 * @param texts - Those of its files.
 */
export function canReachMore({ events, isLimited, lines }: Reading, texts: ReadonlyMap<string, string>): boolean {
  if (isLimited) return true;
  // By line, as an include can stand within a condition. A file that is included twice has each of its lines once in the text.
  const read = new Set<string>();
  for (const event of events) {
    if (event.type !== 'include') continue;
    const { file, from, to } = event.place;
    // An attribute in the target can have another value.
    if (event.outcome === 'unavailable' || textIn(texts, file).slice(from, to).includes('{')) return true;
    read.add(`${event.place.line} ${file}`);
  }
  let written = 0;
  for (const name of lines.keys()) written += textIn(texts, name).match(/include::[^\n]*/g)?.length ?? 0;
  return written > read.size;
}

/** How many lines are looked up in the time it takes to read one. */
const LINES_LOOKED_UP_AS_ONE = 20;

const isUnread = (kind: LineKind | undefined): boolean => kind === undefined || kind === 'skipped' || kind === 'unread';

/** An image whose folder only another reading can say. */
const withoutFolders = (use: FoundUse): FoundUse => (use.folders === undefined ? use : { ...use, folders: NO_FOLDERS });

/** An image with the folder that one of the renders looks for it in; nothing for any other use. */
function imageOfRender({ folders, ...use }: FoundUse, render: keyof Folders): FoundUse | null {
  return folders === undefined ? null : { ...use, folders: { ...NO_FOLDERS, [render]: folders[render] } };
}

/** Collects the uses from the readings of a document, one after the other. */
class UsesInSettings {
  private readonly pace = new Pace();
  private readonly collector: UseCollector;
  /** By the files of the document, the lines that no reading has shown so far. */
  private readonly unread = new Map<string, readonly SourceLine[]>();
  /** The answers with which it was read for the page or the PDF alone. */
  private readonly ofOneRender = new Set<string>();
  private mayReachMore = true;

  constructor(private readonly source: UseSource) {
    this.collector = new UseCollector(source.question);
  }

  *find(): Generator<void, UsesByFile> {
    const { file, answers = NO_ANSWERS } = this.source;
    const source = { ...this.source, isEnough: () => this.isEnough };
    // What is needed of a reading is taken before the next one is made, as each can be large.
    yield* takeEverySetting(source, answers, file, (reading, isDocument) => this.take(reading, isDocument));
    if (!this.isEnough) yield* this.addUnread();
    return this.collector.byFile;
  }

  private isWanted(file: string): boolean {
    return this.source.isWanted?.(file) ?? true;
  }

  /** Whether no file that is left can have another use that somebody asks for. */
  private get isEnough(): boolean {
    const { question, texts } = this.source;
    const canHaveMore = (file: string): boolean => (this.mayReachMore || texts.has(file)) && this.isWanted(file);
    return question?.left.areIn((file) => canHaveMore(file)) === false;
  }

  private *take(reading: Reading, isDocument: boolean): Generator<void, void> {
    const { attributes = NO_ATTRIBUTES, texts, question } = this.source;
    const ofRenders = answersOfRenders(reading.answers, attributes);
    if (ofRenders === null) yield* this.add(reading, isDocument);
    else {
      yield* this.add(reading, isDocument, withoutFolders);
      yield* this.addImagesOf('html', ofRenders.html, reading);
      yield* this.addImagesOf('pdf', ofRenders.pdf, reading);
    }
    question?.left.strikeOut();
    if (question !== undefined && isDocument) this.mayReachMore = canReachMore(reading, texts);
    if (this.isEnough) return;
    if (isDocument) this.expectLinesOf(reading);
    yield* this.strikeOutLinesOf(reading);
  }

  private add(
    reading: Reading,
    isInDocument: boolean,
    asTaken: (use: FoundUse) => FoundUse | null = (use) => use,
  ): Generator<void, void> {
    const take = (use: Omit<FoundUse, 'isInDocument'>): void => {
      if (!this.isWanted(use.file)) return;
      const taken = asTaken({ ...use, isInDocument });
      if (taken !== null) this.collector.add(taken);
    };
    return new ReadingUses(reading, this.source.texts, take).read(this.pace);
  }

  /** Reads the document as one of the renders does, unless that was done, and adds where that looks for the images. */
  private *addImagesOf(render: keyof Folders, answers: ConditionAnswers, parent: Reading): Generator<void, void> {
    const key = `${render} ${keyOf(answers)}`;
    if (this.ofOneRender.has(key)) return;
    this.ofOneRender.add(key);
    const reading = yield* this.source.read(answers, parent);
    yield* this.add(reading, false, (use) => imageOfRender(use, render));
  }

  private expectLinesOf(document: Reading): void {
    for (const file of document.lines.keys()) {
      if (this.isWanted(file)) this.unread.set(file, linesOf(textIn(this.source.texts, file), file));
    }
  }

  private *strikeOutLinesOf(reading: Reading): Generator<void, void> {
    for (const [file, lines] of this.unread) {
      const kinds = kindsIn(reading, file);
      this.pace.count(1 + lines.length / LINES_LOOKED_UP_AS_ONE);
      if (this.pace.isDue()) yield;
      this.unread.set(file, lines.filter(({ number }) => isUnread(kinds[number - 1])));
    }
  }

  /** Adds what the lines use that no reading has shown. */
  private *addUnread(): Generator<void, void> {
    for (const [file, lines] of this.unread) {
      this.pace.count(lines.length % LINES_IN_STEP);
      if (this.pace.isDue()) yield;
      yield* inParts(lines, this.pace, (part) => {
        addWritten(this.collector, part, file);
      });
    }
  }
}

/**
 * Finds what the files of a document define and use, in every setting of its conditions.
 *
 * @param source - Reads the document.
 * @returns Each place once, by its file. A value is that of the first reading with the place, which is the document as it
 *   is where that has it. Between two steps something else may run.
 */
export const usesInEverySetting = (source: UseSource): Generator<void, UsesByFile> => new UsesInSettings(source).find();
