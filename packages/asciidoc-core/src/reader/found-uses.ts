import type { TextRange } from '../types';
import type { PlacesLeft } from './asked-places';
import { mayHoldImage, type AttributeUse, type ImageFolders } from './attribute-uses';
import { PDF_RENDER_INTRINSIC_ATTRIBUTES } from '../render-intrinsics';
import { isComparison, NO_ANSWERS, type ConditionAnswers } from './conditions';
import { takeEverySetting, type SettingSource } from './every-setting';
import { imagesWritten } from './inline-images';
import { blockMacroOf, directiveOf, entryOf } from './line-grammar';
import { passthroughsIn, rangeAt } from './passthroughs';
import { ownPlaceOf } from './place';
import type { DocumentPart } from './document-parts';
import { mayHoldLinks } from './inline-ids';
import type { Reading } from './read-options';
import { keyOf, kindsIn, lastSureLines } from './read-structure';
import { linesOf, type SourceLine } from './source-line';
import { inParts, LINES_IN_STEP, Pace } from './steps';
import { nextOf } from './stretches';
import {
  rangesOf,
  type EntryEvent,
  type ImageEvent,
  type LineKind,
  type MarkupText,
  type Place,
  type StructureEvent,
  type UseEvent,
} from './structure';

/** A place that defines or uses an attribute, shows an image or includes a file. */
export interface FoundUse {
  /** `definition` for an entry, a `{set:}` and a counter, `condition` for a name an `ifdef`, `ifndef` or `endif` asks for. */
  readonly kind: 'definition' | 'reference' | 'condition' | 'image' | 'include';
  /** The attribute, or the target of an image or include, as it is written. */
  readonly name: string;
  /** The file it stands in. */
  readonly file: string;
  /** The number of its line, or of the first one. */
  readonly line: number;
  /** All of it: `{name}`, the entry with its value, the directive, the macro up to the end of its line. */
  readonly whole: TextRange;
  /** The name or target alone. */
  readonly place: TextRange;
  /**
   * Of a reference what stands there, and of a definition what it gives the attribute; null for a reference without a
   * value and a definition that unsets it. Missing for all else, where no reading shows the line, and where the values of
   * the document have grown too long to keep them.
   */
  readonly value?: string | null;
  /** Set where the page has no value and the PDF has one. */
  readonly isSetInPdf?: true;
  /** Set for an entry below the header of the document. */
  readonly isInBody?: true;
  /** False where the render drops the block it stands in, but true in a line that is only dropped for an attribute without a value. */
  readonly isShown: boolean;
  /** False where only a reading with other attributes has it, or none. */
  readonly isInDocument: boolean;
  /** Of an image, the folders it is looked for in, in each reading that shows it. */
  readonly folders?: { readonly html: ReadonlySet<string>; readonly pdf: ReadonlySet<string> };
  /** Of an image with an attribute in its name, the name with the values it has, in each reading that shows it. */
  readonly targets?: ReadonlySet<string>;
  /** Set for an image that may be looked for in yet another folder, as the render reads files above it that were too much here. */
  readonly isUnsure?: true;
}

/** The uses of a document by the file they stand in. */
export type UsesByFile = ReadonlyMap<string, readonly FoundUse[]>;

/** What opens a use of an attribute, up to the end of its name. */
const OPENER = /(\\)?\{(?:(set|counter2?):!?)?([\p{Alphabetic}\p{N}\p{Pc}][\p{Alphabetic}\p{N}\p{Pc}-]*)/gu;
const BRACE = /\}/g;

const INCLUDE = 'include::';

/** The names a render sets for its format. */
const FORMAT = /^(?:backend|basebackend|filetype)(?:-|$)/;
const COMPARES_FORMAT = /\{(?:backend|basebackend|filetype)[-}]/i;

type Placed = Pick<FoundUse, 'file' | 'line' | 'whole' | 'place'>;

const rangeOf = ({ from, to }: TextRange): TextRange => ({ from, to });

/** Behind what goes on from one place to another, of which nothing counts that stands in another file or copy. */
const endOf = (first: Place, last: Place): number => (last.file === first.file && last.repeat === first.repeat ? last.to : first.to);

const placedAt = (whole: Place, place: TextRange): Placed => ({ file: whole.file, line: whole.line, whole: rangeOf(whole), place: rangeOf(place) });

/** What a use can be. */
export type KindOfUse = FoundUse['kind'];

const KINDS_OF_USE: readonly KindOfUse[] = ['definition', 'reference', 'condition', 'image', 'include'];
const ALL_KINDS: ReadonlySet<KindOfUse> = new Set(KINDS_OF_USE);

/** Names a use among all of a file. A number takes no memory of its own. */
const numberOfUse = ({ kind, place }: Pick<FoundUse, 'kind' | 'place'>): number => place.from * KINDS_OF_USE.length + KINDS_OF_USE.indexOf(kind);

type Folders = NonNullable<FoundUse['folders']>;

const REFERENCE_IN_NAME = /\{[^{}]*\}/g;

const placeKey = (file: string, from: number): string => `${from}\t${file}`;

/** Finds the name of an image with the values of the attributes in it. Nothing for a name without any. */
function targetsOf(name: string, { file, from }: Place, uses: () => ReadonlyMap<string, AttributeUse>): Pick<FoundUse, 'targets'> {
  if (!name.includes('{')) return {};
  return { targets: new Set([name.replaceAll(REFERENCE_IN_NAME, (written, index: number) => uses().get(placeKey(file, from + index))?.value ?? written)]) };
}

/** Finds uses by their place, looked up once and only if somebody asks. */
function byPlace(uses: readonly AttributeUse[] = []): () => ReadonlyMap<string, AttributeUse> {
  let known: ReadonlyMap<string, AttributeUse> | null = null;
  return () => (known ??= new Map(uses.map((use) => [placeKey(use.place.file, use.place.from), use])));
}

const asSets = ({ html, pdf }: ImageFolders): { readonly folders: Folders } => ({ folders: { html: new Set([html]), pdf: new Set([pdf]) } });

const NO_ATTRIBUTES: ReadonlyMap<string, string> = new Map();

const NO_FOLDERS: Folders = { html: new Set(), pdf: new Set() };

const textIn = (texts: ReadonlyMap<string, string>, file: string): string => texts.get(file) ?? '';

/** Collects uses, each place once. */
export class UseCollector {
  private readonly found = new Map<string, Map<number, FoundUse>>();
  private readonly joined = new WeakMap<FoundUse, { readonly html: Set<string>; readonly pdf: Set<string>; readonly targets: Set<string> }>();

  /** @param question - Which uses are looked for; all without it. */
  constructor(private readonly question?: UseQuestion) {}

  /**
   * Adds a use.
   *
   * @param use - The next one.
   */
  add(use: FoundUse): void {
    if (this.question?.isAsked(use) === false) return;
    if (this.isFinal(use)) this.question?.left.note(use.file, use.place);
    const uses = this.found.get(use.file) ?? new Map<number, FoundUse>();
    const key = numberOfUse(use);
    const before = uses.get(key);
    if (before === undefined) {
      this.found.set(use.file, uses.set(key, use));
      return;
    }
    // The document as it is comes before other settings, and what is shown before what is not. A text that is replaced
    // twice, as the title of a section for its id and for the page, needs one value.
    const isAsGood = before.isInDocument === use.isInDocument && (use.isShown || !before.isShown);
    const isBetter = isAsGood && typeof before.value !== 'string' && typeof use.value === 'string';
    if (isBetter) uses.set(key, use);
    else if (before.folders !== undefined && use.folders !== undefined) {
      uses.set(key, this.join(before, use, before.folders, use.folders));
    }
  }

  /** Puts together what two readings say of an image. The same sets grow with each of them, as there can be very many. */
  private join(before: FoundUse, use: FoundUse, folders: Folders, more: Folders): FoundUse {
    const known = this.joined.get(before);
    const { html, pdf, targets } = known ?? {
      html: new Set(folders.html),
      pdf: new Set(folders.pdf),
      targets: new Set(before.targets),
    };
    for (const folder of more.html) html.add(folder);
    for (const folder of more.pdf) pdf.add(folder);
    for (const target of use.targets ?? []) targets.add(target);
    if (known !== undefined && (before.isUnsure || !use.isUnsure)) return before;
    const all: FoundUse = {
      ...before,
      folders: { html, pdf },
      ...(targets.size > 0 && { targets }),
      ...(use.isUnsure && { isUnsure: true }),
    };
    this.joined.set(all, { html, pdf, targets });
    return all;
  }

  /** Whether no other reading can tell more of a use: a value that is missing here, or the folder of an image. */
  private isFinal({ kind, isInDocument, value, folders }: FoundUse): boolean {
    if (kind === 'image') return folders !== undefined && this.question?.haveImagesOneFolder === true;
    return isInDocument || typeof value === 'string' || kind === 'condition' || kind === 'include';
  }

  /** All of them, by file and in the order they stand there. */
  get byFile(): UsesByFile {
    return new Map([...this.found].map(([file, uses]) => [file, inOrder(uses)]));
  }
}

/** The uses in a file as they stand there. */
const inOrder = (uses: ReadonlyMap<number, FoundUse>): FoundUse[] =>
  [...uses.values()].toSorted((one, other) => one.place.from - other.place.from);

const KINDS: Readonly<Record<AttributeUse['kind'], FoundUse['kind']>> = {
  reference: 'reference',
  set: 'definition',
  counter: 'definition',
  condition: 'condition',
};

/** The images in a stretch of a file as it is written, which starts at an offset. */
function* imagesIn(text: string, start: number): Generator<Pick<FoundUse, 'kind' | 'name' | 'whole' | 'place'>> {
  for (const {
    whole: [from, to],
    target,
  } of imagesWritten(text)) {
    yield {
      kind: 'image',
      name: text.slice(...target),
      whole: { from: start + from, to: start + to },
      place: { from: start + target[0], to: start + target[1] },
    };
  }
}

/**
 * Finds what stands below an include that was too much to look through, which could have named another folder for images.
 *
 * @param parts - All of a document.
 * @returns For a file, the last line that no such include stands above.
 */
export function sureLinesOf(parts: ReadonlyArray<Pick<DocumentPart, 'events'>>): (file: string) => number {
  const isUnsure = parts.some(({ events }) => events.some((event) => event.type === 'include' && event.outcome === 'unavailable' && event.isPartial));
  return isUnsure ? lastSureLines({ events: parts.flatMap(({ events }) => events) }) : () => Infinity;
}

/** Takes the uses of one reading out of it. */
export class ReadingUses {
  private readonly isCompatible: boolean;
  /** What the line uses that was read last, which is that of an image behind it. */
  private last = byPlace();

  /**
   * Starts to look for them.
   *
   * @param reading - The reading, or some parts of one.
   * @param texts - The text of every file in it, by its name.
   * @param take - Gets each use.
   * @param kinds - Those that are wanted.
   * @param lastSure - Says for a file which lines are sure. It has to know the whole document, not only the parts.
   */
  constructor(
    private readonly reading: Pick<Reading, 'attributes' | 'events' | 'markup'>,
    private readonly texts: ReadonlyMap<string, string>,
    private readonly take: (use: Omit<FoundUse, 'isInDocument'>) => void,
    private readonly kinds = ALL_KINDS,
    private readonly lastSure = sureLinesOf([reading]),
  ) {
    this.isCompatible = reading.attributes.has('compat-mode');
  }

  /**
   * Goes through all of the reading.
   *
   * @param pace - Says when something else may run.
   */
  *read(pace: Pace): Generator<void, void> {
    for (const event of this.reading.events) {
      pace.count();
      if (pace.isDue()) yield;
      this.addEvent(event);
    }
    const areAttributesWanted = [...this.kinds].some((kind) => kind !== 'image' && kind !== 'include');
    for (const text of this.reading.markup) {
      const { uses = [], isShown, isDropped = false } = text;
      pace.count(uses.length % LINES_IN_STEP);
      if (pace.isDue()) yield;
      if (areAttributesWanted) {
        yield* inParts(uses, pace, (part) => {
          this.addAll(part, isShown || isDropped);
        });
      }
      if (this.kinds.has('image')) yield* this.addImages(text, pace);
    }
  }

  private addEvent(event: StructureEvent): void {
    if (event.type === 'use') {
      this.addAll(event.uses, event.isRead);
      this.last = byPlace(event.uses);
      if (event.folders !== undefined && this.kinds.has('image')) this.addWritten(event, event.folders);
    }
    if (event.type === 'entry' && this.kinds.has('definition')) this.addEntry(event);
    if (event.type === 'image' && this.kinds.has('image')) this.addImage(event);
    if (event.type === 'include' && this.kinds.has('include')) this.addInclude(event.place);
  }

  private addEntry({ name, value, place, namePlace, end, isInBody }: EntryEvent): void {
    const placed = placedAt(place, namePlace);
    const whole = { from: place.from, to: endOf(place, end) };
    this.add({ kind: 'definition', name, ...placed, whole, value, ...(isInBody && { isInBody }) }, true);
  }

  private addImage({ target, targetPlace, place, folders }: ImageEvent): void {
    const placed = placedAt(place, targetPlace);
    const targets = targetsOf(target, targetPlace, this.last);
    this.add({ kind: 'image', name: target, ...placed, ...targets, ...asSets(folders) }, true);
  }

  private add(use: Omit<FoundUse, 'isShown' | 'isInDocument'>, isShown: boolean): void {
    const isUnsure = use.kind === 'image' && use.line > this.lastSure(use.file);
    this.take({ ...use, isShown, ...(isUnsure && { isUnsure }) });
  }

  private addAll(uses: readonly AttributeUse[], isShown: boolean): void {
    for (const { kind: written, name, place, namePlace, value, isSetInPdf, isLeftOut } of uses) {
      const kind = KINDS[written];
      if (!this.kinds.has(kind)) continue;
      const said = { ...(value !== undefined && { value }), ...(isSetInPdf && { isSetInPdf }) };
      this.add({ kind, name, ...placedAt(place, namePlace), ...said }, isShown && isLeftOut === undefined);
    }
  }

  private textBetween({ file, from }: Place, { to }: Pick<TextRange, 'to'>): string {
    return textIn(this.texts, file).slice(from, to);
  }

  private addInclude(place: Place): void {
    const written = this.textBetween(place, place);
    const target = written.slice(INCLUDE.length, written.indexOf('['));
    const from = place.from + INCLUDE.length;
    this.add({ kind: 'include', name: target, ...placedAt(place, { from, to: from + target.length }) }, true);
  }

  private addWritten({ place: first, end: last, isRead }: UseEvent, folders: ImageFolders): void {
    const { file, line } = first;
    const written = this.textBetween(first, { to: endOf(first, last) });
    for (const image of imagesIn(written, first.from)) {
      const targets = targetsOf(image.name, { ...first, ...image.place }, this.last);
      this.add({ ...image, file, line, ...targets, ...asSets(folders) }, isRead);
    }
  }

  private *addImages({ folders, foldersInPassed = folders, lines, substitutions, isShown, uses }: MarkupText, pace: Pace): Generator<void, void> {
    if (folders === undefined || foldersInPassed === undefined || !substitutions.includes('macros')) return;
    const whole = lines.map(({ text }) => text).join('\n');
    const { around, read } = passthroughsIn(whole, this.isCompatible);
    const images = [...imagesWritten(around)].map((image) => ({ ...image, places: folders }));
    for (const { range: [from, to] } of read) {
      for (const image of imagesWritten(whole.slice(0, to + 1), from)) images.push({ ...image, places: foldersInPassed });
    }
    const ranges = rangesOf(lines);
    const inText = byPlace(uses);
    for (const { whole: [at, end], target: [from, to], places } of images) {
      pace.count();
      if (pace.isDue()) yield;
      const line = rangeAt(ranges, at);
      const { source } = lines[line];
      const [start, behind] = ranges[line];
      // A list can go on in the lines below, but what is changed stands in front of it.
      const place = ownPlaceOf(source, at - start, Math.min(end, behind - 1) - start);
      const targetPlace = ownPlaceOf(source, from - start, to - start);
      if (place === null || targetPlace === null) continue;
      const name = whole.slice(from, to);
      this.add({ kind: 'image', name, ...placedAt(place, targetPlace), ...targetsOf(name, targetPlace, inText), ...asSets(places) }, isShown);
    }
  }
}

/**
 * Leaves of a part of a document only what says which attributes, files, images and ids are used in it: most lines of a
 * text hold none, and take more memory than all else.
 *
 * @param part - What was found in it.
 */
export function onlyUses(part: DocumentPart): DocumentPart {
  const markup: MarkupText[] = [];
  /** Those of the texts before, where only the uses are left of these: the next ones are put with them. */
  let together: AttributeUse[] = [];
  for (const text of part.markup) {
    const last = markup.at(-1);
    if (text.lines.some((line) => mayHoldLinks(line.text) || (text.folders !== undefined && mayHoldImage(line)))) markup.push(text);
    else if (text.uses !== undefined) {
      if (last?.uses !== together || last.isShown !== text.isShown || last.isDropped !== text.isDropped) {
        together = [];
        markup.push({ ...text, lines: [], uses: together });
      }
      for (const use of text.uses) together.push(use);
    }
  }
  return { ...part, markup };
}

/** What the uses of a line have in common that no reading shows. */
const UNREAD = { isShown: false, isInDocument: false } as const;

/** The attributes in a line by its text alone, outside its passthroughs. */
function* attributesWritten({ text, from: start }: SourceLine): Generator<Pick<FoundUse, 'kind' | 'name' | 'whole' | 'place' | 'value'>> {
  if (!text.includes('{')) return;
  const { all } = passthroughsIn(text, false);
  const closing = nextOf(text, BRACE);
  for (const { index, 0: opener, 1: backslash, 2: directive, 3: name } of text.matchAll(OPENER)) {
    const behind = index + opener.length;
    const end = closing(behind);
    if (end === undefined) return;
    if (backslash !== undefined || rangeAt(all, index) !== -1 || !(directive === undefined ? end[0] === behind : ':!}'.includes(text.charAt(behind)))) continue;
    const ranges = { whole: { from: start + index, to: start + end[1] }, place: { from: start + behind - name.length, to: start + behind } };
    yield { kind: directive === undefined ? 'reference' : 'definition', name, ...ranges };
  }
}

/**
 * Finds what a line uses that no reading shows, by its text alone: an author can show it.
 *
 * @param line - Any of a file.
 * @param file - The name of that file.
 */
export function* usesWritten(line: SourceLine, file: string): Generator<FoundUse> {
  const { text, number, from: start } = line;
  const all = { file, line: number, ...UNREAD };
  const whole = { from: start, to: start + text.length };
  const directive = directiveOf(text);
  if (directive?.isEscaped === false && directive.target !== '') {
    let from = start + directive.name.length + 2;
    const isInclude = directive.name === 'include';
    for (const name of isInclude ? [directive.target] : directive.target.split(/[+,]/)) {
      if (name !== '') yield { ...all, kind: isInclude ? 'include' : 'condition', name, whole, place: { from, to: from + name.length } };
      from += name.length + 1;
    }
  }
  const entry = entryOf(text);
  if (entry !== null) {
    const isUnset = /^!|!$/.test(entry.name);
    const from = start + (entry.name.startsWith('!') ? 2 : 1);
    const name = entry.name.replace(/^!|!$/, '');
    yield { ...all, kind: 'definition', name: name.toLowerCase(), whole, place: { from, to: from + name.length }, value: isUnset ? null : entry.value };
  }
  for (const use of attributesWritten(line)) yield { ...all, ...use };
  const macro = blockMacroOf(text);
  if (macro?.name === 'image') {
    yield {
      ...all,
      kind: 'image',
      name: macro.target,
      whole,
      place: { from: start + macro.start - 1 - macro.target.length, to: start + macro.start - 1 },
    };
  }
  for (const image of imagesIn(text, start)) yield { ...all, ...image };
}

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

/** What somebody wants to know of the uses. */
export interface UseQuestion {
  /**
   * Whether a use is one of them.
   *
   * @param use - One that was found.
   */
  readonly isAsked: (use: Pick<FoundUse, 'kind' | 'name'>) => boolean;
  /** Whether an image is looked for in the same folder in every setting. */
  readonly haveImagesOneFolder: boolean;
  /** Where there can be some that no reading had so far. */
  readonly left: PlacesLeft;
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
