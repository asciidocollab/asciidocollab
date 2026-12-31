import { MAX_INCLUDE_DEPTH, holdsDirectives } from './include-selection';
import { readAttributeList, textOf, type ListedAttributes } from './attribute-list';
import { conditionOf } from './conditions';
import type { AnswerSource, DocumentAttributes } from './document-attributes';
import { withCharacters } from './entities';
import { asksForPart, includedLines, startsRows, withoutPlainText } from './included-lines';
import { canBeUnderlined, directiveOf, type Directive } from './line-grammar';
import type { LineSource } from './line-reader';
import { partOf, withText, type FileLines, type SourceLine } from './source-line';
import { canInclude, CHARACTERS_SEARCHED_AS_LINE, MAX_SEARCHED_CHARACTERS, type Spent } from './spent';
import { LINES_IN_STEP, type Pace } from './steps';
import { placeOf, type Changeable, type IncludeEvent, type ReadRegion, type SkippedRegion } from './structure';
import type { StructureRecorder } from './structure-recorder';

/** What the host knows about the target of an include. `file` is the name its lines are given, which can be any. */
export type IncludeAnswer =
  | { readonly file: string; readonly content: string }
  /** There is no such file, which the render says in the text. */
  | 'missing'
  /** The render includes no files, and leaves the directive in the text. */
  | 'text'
  /** The host cannot tell. Nothing is put in its place, and what stands below it is not certain. */
  | 'unavailable';

/**
 * Finds the file an include directive names.
 *
 * @param target - The target, with its attribute references replaced.
 * @param from - The file the directive stands in.
 * @param open - That file and those it is included through. The reader includes one of them again, down to the
 *   depth Asciidoctor allows, unless the host says there is none.
 * @returns The file and its text, or why there is none.
 */
export type IncludeResolver = (target: string, from: string, open: ReadonlySet<string>) => IncludeAnswer;

/** How many characters of names in a condition take about as long as a line. */
const CHARACTERS_OF_NAMES = 64;

/** A joint or a comment in a list, which is text where what comes below makes it so. */
const MAY_BE_TEXT = /^(?:\+$|\/\/\/)/;

/** The file an include has opened, or none. */
interface FoundFile {
  readonly name: string | null;
  readonly repeat: number;
  readonly isPartial: boolean;
}

const NO_FILE: FoundFile = { name: null, repeat: 0, isPartial: false };

/** A file that was included, and the one before it. */
export interface IncludedFile {
  /** Its name. */
  readonly file: string;
  /** The file with the directive, or null where that is read through this one. */
  readonly from: string | null;
  /** The one before it, or null for the first. */
  readonly before: IncludedFile | null;
  /** How many files were included up to this one. */
  readonly count: number;
}

/** A file that is included. */
interface TakenFile {
  readonly file: string;
  readonly content: string;
  /** Whether it can include others. */
  readonly isAsciiDoc: boolean;
  /** How often it was included before. */
  readonly repeat: number;
}

/** What the files of one document have in common. */
export interface PreprocessorContext {
  /** As they are at the line that is read. */
  readonly attributes: DocumentAttributes;
  /** Learns of directives and skipped regions. */
  readonly recorder: StructureRecorder;
  /** Finds the text of an include. */
  readonly resolveInclude: IncludeResolver;
  /** The conditions to answer the other way round. */
  readonly answers: AnswerSource;
  /** The files included so far. */
  readonly included: IncludedFiles;
  /** How much was included so far, which is limited: a file that includes itself twice would never end. */
  readonly spent: Spent;
  /** How many lines of included files and uses in them there may be. */
  readonly mostTaken?: number;
  /** Those that are included, line by line. */
  readonly files: FileLines;
  /** Whether they are read only for what they do to the lines below them. */
  readonly areShort: boolean;
  /** Counts the lines, to say when something else may run. */
  readonly pace: Pace;
}

/** What is known of the files up to one of them: how often each was included, and which one has included it last. */
interface CountedFiles {
  readonly last: IncludedFile | null;
  readonly times: ReadonlyMap<string, number>;
  readonly from: ReadonlyMap<string, string>;
}

const NOTHING_COUNTED: CountedFiles = { last: null, times: new Map(), from: new Map() };

/** How many files behind those that were counted last are counted anew each time. */
const MAX_BEHIND = 64;

/** Those that were counted last. The thousands of short runs in a long book each go on a little below the one before. */
let counted = NOTHING_COUNTED;

/** The files up to one, back to those that were counted last, or null where these are not among the nearest. */
function filesBehind({ last }: CountedFiles, newest: IncludedFile | null): IncludedFile[] | null {
  const files: IncludedFile[] = [];
  let file = newest;
  for (; file !== null && file !== last && files.length < MAX_BEHIND; file = file.before) files.push(file);
  return file === last ? files.toReversed() : null;
}

function countUpTo(last: IncludedFile | null): CountedFiles {
  const files: IncludedFile[] = [];
  for (let file = last; file !== null; file = file.before) files.push(file);
  const times = new Map<string, number>();
  const from = new Map<string, string>();
  for (const { file, from: includer } of files.toReversed()) {
    times.set(file, (times.get(file) ?? 0) + 1);
    if (includer !== null) from.set(file, includer);
  }
  return { last, times, from };
}

/** Knows which files were included, how often and from where. */
export class IncludedFiles {
  /** What others have included, which many runs have in common. */
  private readonly above: CountedFiles;
  /** What was included since, over that. */
  private times = new Map<string, number>();
  private readonly from = new Map<string, string>();
  private newest: IncludedFile | null;

  /**
   * Goes on where others have included some already.
   *
   * @param last - The last of them, or null for none.
   */
  constructor(last: IncludedFile | null = null) {
    const behind = filesBehind(counted, last);
    if (behind === null) counted = countUpTo(last);
    this.above = counted;
    this.newest = last;
    for (const { file, from } of behind ?? []) {
      this.times.set(file, this.timesOf(file) + 1);
      if (from !== null) this.from.set(file, from);
    }
  }

  /** The one that was included last, from which all others can be reached. */
  get last(): IncludedFile | null {
    return this.newest;
  }

  /** How often a file was included. */
  timesOf(file: string): number {
    return this.times.get(file) ?? this.above.times.get(file) ?? 0;
  }

  /** A file and those it is included through. */
  filesThrough(file: string): ReadonlySet<string> {
    const files = new Set<string>();
    for (let next: string | undefined = file; next !== undefined && !files.has(next); next = this.from.get(next) ?? this.above.from.get(next)) files.add(next);
    return files;
  }

  /**
   * Notes that a file is included.
   *
   * @param file - Its name.
   * @param includer - The file with the directive.
   */
  add(file: string, includer: string): void {
    // A file that includes itself, be it through others, is still open through the one that included it first.
    const from = this.filesThrough(includer).has(file) ? null : includer;
    if (from !== null) this.from.set(file, from);
    this.newest = { file, from, before: this.newest, count: (this.newest?.count ?? 0) + 1 };
    this.times.set(file, this.timesOf(file) + 1);
  }

  /**
   * Remembers how often each file was included.
   *
   * @returns What goes back to it. From where a file was included last stays.
   */
  save(): () => void {
    const times = new Map(this.times);
    const { newest } = this;
    return () => {
      this.times = times;
      this.newest = newest;
    };
  }
}

/** A file, or a part of one, that is being read. */
export interface OpenFile {
  /** The name its lines carry. */
  readonly name: string;
  /** How often it was included before. */
  readonly repeat: number;
  /** Those of its lines that are taken. */
  readonly lines: readonly SourceLine[];
  /** The index of the next line. */
  readonly at: number;
  /** A line that was handed back, to be read in place of the next one. */
  readonly back: SourceLine | null;
  /** Whether its directives count. */
  readonly isRead: boolean;
  /** How many files may be open for another to be included. */
  readonly maxDepth: number;
}

/** Which files are open, and where in them. */
export interface SourcePlace {
  /** The document itself. */
  readonly document: OpenFile;
  /** The files that are open in it, of which the last one is read. */
  readonly files: readonly OpenFile[];
  /** The regions that are open, all of whose lines are read. */
  readonly regions: readonly OpenRegion[];
  /** The line that was handed out last. */
  readonly last: SourceLine | null;
}

/** A region that is open, and whether its lines are left out. */
export interface OpenRegion {
  /** The names that end it, in small letters. */
  readonly target: string;
  /** Whether nobody reads its lines. */
  readonly isSkipped: boolean;
  /** The lines the outermost region that leaves lines out has left out so far. */
  readonly leftOut: Map<string, Set<number>>;
  /** What is noted of it, to learn where it ends. Null within a region that is left out. */
  readonly noted: Changeable<SkippedRegion | ReadRegion> | null;
}

/** What is noted of a region whose lines are read, or null where nothing is. */
export function readRegionOf({ noted }: OpenRegion): ReadRegion | null {
  return noted !== null && 'opposite' in noted ? noted : null;
}

/**
 * Hands out the lines of a document as its render reads them: with the lines of included files in the place of their
 * directives and without those of regions whose condition is not met (`PreprocessorReader` of Asciidoctor). A directive
 * is decided when its line is reached, with the attributes set by then.
 */
export class Preprocessor implements LineSource {
  /** The file that is being read. */
  private file: Changeable<OpenFile>;
  /** Those it is included through, the innermost last. */
  private filesAround: Array<Changeable<OpenFile>> = [];
  private regions: OpenRegion[] = [];
  private isWritten = false;
  /** The line handed out last. */
  private last: SourceLine | null = null;
  /** The escaped directive that was handed out last, without its backslash and with it. */
  private escaped: { readonly read: SourceLine; readonly written: SourceLine } | null = null;
  /** How many files may be open at most, which the host can limit with `max-include-depth`. */
  private readonly deepest: number;
  /** Whether a table above can be one whose rows are lines without a mark, each of which counts. It has ended where a run goes on. */
  private mayHaveRows = false;
  /** How many lines were taken from the files, with those that are handed out to nobody. */
  linesTaken = 0;
  /** How many lines of the document itself were looked at. Its end counts as one more. */
  linesSeen = 0;
  /** Whether it was asked for a line that is further away than it was to look. */
  isWaiting = false;

  /**
   * Starts at the first line.
   *
   * @param lines - Those of the file itself.
   * @param context - What it shares with the files it includes.
   */
  constructor(lines: readonly SourceLine[], private readonly context: PreprocessorContext) {
    this.deepest = Math.min(MAX_INCLUDE_DEPTH, Math.max(0, context.attributes.numberIn('max-include-depth')));
    this.file = { name: lines[0]?.file ?? '', repeat: 0, lines, at: 0, back: null, isRead: true, maxDepth: this.deepest };
  }

  /** @inheritdoc */
  next(): SourceLine | undefined {
    return this.nextWithin(Infinity) ?? undefined;
  }

  /** @inheritdoc */
  nextWithin(count: number): SourceLine | null | undefined {
    this.isWaiting = false;
    // Where a region leaves lines out nobody could go on from here.
    for (let done = 0; done < count || (this.skippedRegion !== undefined && done < LINES_IN_STEP); done++) {
      const line = this.peekAsWritten();
      if (line === undefined) {
        const around = this.filesAround.pop();
        if (around === undefined) return undefined;
        this.file = around;
        continue;
      }
      this.file.at++;
      this.file.back = null;
      this.linesTaken++;
      this.context.pace.count();
      this.mayHaveRows ||= this.context.areShort && startsRows(line);
      const read = this.file.isRead ? this.process(line) : line;
      if (read === null) continue;
      this.last = read;
      return read;
    }
    this.isWaiting = true;
    return null;
  }

  /** @inheritdoc */
  peekAsWritten(): SourceLine | undefined {
    const { lines, at, back } = this.file;
    if (this.filesAround.length === 0) this.linesSeen = Math.max(this.linesSeen, at + 1);
    return back ?? lines[at];
  }

  /** @inheritdoc */
  readAsWritten(isOn: boolean): void {
    if (isOn ? !this.file.isRead : !this.isWritten) return;
    // Where an included file ends in between, the directives of the one around it count again, as in Asciidoctor.
    this.file.isRead = !isOn;
    this.isWritten = isOn;
  }

  /** @inheritdoc */
  takeBack(line: SourceLine): void {
    this.file.at--;
    this.file.back = line;
  }

  /** @inheritdoc */
  save(): (held: readonly SourceLine[]) => void {
    const file = { ...this.file };
    const filesAround = [...this.filesAround];
    const regions = [...this.regions];
    const { last } = this;
    const goBackToIncludes = this.context.included.save();
    return (held) => {
      // The files around stay where they are by now, with the lines that were held on top: some of their lines are read
      // twice and some never, as `PreprocessorReader.restoreSave` keeps their arrays.
      this.filesAround = filesAround.map((around) => (around === this.file ? { ...around, lines: [...held, ...this.file.lines.slice(this.file.at)], at: 0, back: null } : { ...around }));
      goBackToIncludes();
      this.last = last;
      this.file = file;
      this.regions = regions;
    };
  }

  /**
   * The place in all open files, where it says all there is to know: no region leaves lines out, and no line was handed back.
   *
   * @param held - The line that was looked at and is read next, or null where none was found yet.
   * @returns Null where more than the place would be needed to go on from here.
   */
  placeBetween(held: SourceLine | null): SourcePlace | null {
    if (this.skippedRegion !== undefined || this.isWritten || this.file.back !== null || (held === null ? !this.isWaiting : this.escaped?.read === held)) return null;
    const [document, ...files] = [...this.filesAround, this.file].map((file) => ({ ...file }));
    return { document, files, regions: [...this.regions], last: this.last };
  }

  /**
   * Goes on from such a place.
   *
   * @param place - Where another one was that read the same document.
   */
  goTo({ document, files, regions, last }: SourcePlace): void {
    const open = [document, ...files].map((file) => ({ ...file }));
    [this.file] = open.splice(-1);
    this.filesAround = open;
    this.regions = regions.map((region) => {
      const read = readRegionOf(region);
      return { ...region, noted: read && this.context.recorder.addReadRegion({ ...read, end: null }) };
    });
    this.linesSeen = document.at;
    this.last = last;
  }

  /** @inheritdoc */
  withEscape(line: SourceLine): SourceLine | null {
    return this.escaped?.read === line ? this.escaped.written : null;
  }

  /** The region that leaves out the line that is read, if one does. */
  private get skippedRegion(): OpenRegion | undefined {
    const region = this.regions.at(-1);
    return region?.isSkipped ? region : undefined;
  }

  /** What a line of an AsciiDoc file is after its directives: a line to read, or null where nothing is left of it. */
  private process(line: SourceLine): SourceLine | null {
    const directive = directiveOf(line.text);
    if (directive !== null && directive.name !== 'include') {
      if (directive.isEscaped) return this.unescape(line);
      this.enterOrLeave(directive, line);
      return null;
    }
    const region = this.skippedRegion;
    if (region !== undefined) {
      this.leaveOut(line, region.leftOut);
      return null;
    }
    if (directive === null) return line;
    return directive.isEscaped ? this.unescape(line) : this.include(directive, line);
  }

  private unescape(line: SourceLine): SourceLine {
    const read = partOf(line, 1);
    this.escaped = { read, written: line };
    return read;
  }

  private leave(line: SourceLine): void {
    const noted = this.regions.pop()?.noted;
    if (noted && noted.place.file === line.file) noted.end = placeOf(line);
  }

  private leaveOut(line: SourceLine, leftOut: OpenRegion['leftOut']): void {
    this.context.recorder.mark(line, 'skipped');
    if (line.file !== null) leftOut.set(line.file, (leftOut.get(line.file) ?? new Set()).add(line.number));
  }

  private enterOrLeave(directive: Directive, line: SourceLine): void {
    const { recorder, attributes, answers, pace } = this.context;
    if (directive.name === 'endif') {
      const target = directive.target.toLowerCase();
      if (directive.text === '' && (target === '' || target === this.regions.at(-1)?.target)) this.leave(line);
    }
    const around = this.skippedRegion;
    if (around === undefined) recorder.mark(line, 'directive');
    else this.leaveOut(line, around.leftOut);
    const condition = directive.name === 'endif' ? null : conditionOf(directive);
    if (around === undefined && directive.name === 'ifeval') recorder.addUses(line, attributes);
    else if (around === undefined && directive.target !== '') recorder.addCondition(line, directive.target, directive.name.length + 2);
    pace.count(directive.target.length / CHARACTERS_OF_NAMES);
    if (condition === null) return;
    const hasText = directive.name !== 'ifeval' && directive.text !== '';
    let isSkipped = true;
    let noted: OpenRegion['noted'] = null;
    const leftOut = around?.leftOut ?? new Map<string, Set<number>>();
    if (around === undefined) {
      const { isMet, opposite, ways } = condition(attributes, answers);
      isSkipped = !isMet;
      const place = placeOf(line);
      const end = hasText ? place : null;
      if (place !== null) noted = isSkipped ? recorder.addSkippedRegion({ place, needs: opposite, ways, lines: leftOut, end }) : recorder.addReadRegion({ place, opposite, end });
    }
    if (!hasText) this.regions.push({ target: directive.name === 'ifeval' ? '' : directive.target.toLowerCase(), isSkipped, leftOut, noted });
    else if (isSkipped) this.leaveOut(line, leftOut);
    else {
      // The text of a condition that is met is a line like any other, which may be a directive itself.
      this.takeBack(partOf(line, directive.start, directive.start + directive.text.trimEnd().length));
    }
  }

  /** Opens the file an include names, or says in the text that there is none. */
  private include(directive: Directive, line: SourceLine): SourceLine | null {
    const { attributes, recorder, spent, included } = this.context;
    const policy = attributes.get('attribute-missing');
    const { maxDepth } = this.file;
    const isTooDeep = this.filesAround.length >= maxDepth;
    recorder.addUses(partOf(line, 0, directive.start), attributes);
    const target = attributes.substitute(directive.target, policy === 'warn' ? 'drop-line' : undefined);
    const file = line.file ?? '';
    recorder.mark(line, 'include');
    if (target !== '' && isTooDeep) return this.found(line, target, 'text', line);
    let answer: IncludeAnswer = 'missing';
    if (target !== '') answer = canInclude(spent) ? this.context.resolveInclude(withCharacters(target), file, included.filesThrough(file)) : this.refuse();
    // For a file nobody knows the list is read as for any other.
    if (answer !== 'text') recorder.addUses(partOf(line, directive.start), attributes);
    if (answer === 'unavailable') return this.found(line, target, 'unavailable', null);
    // What the render writes in the place of the directive has the target with its references replaced.
    if (answer === 'text') {
      const role = attributes.has('compat-mode') ? '' : `role=include${directive.text === '' ? '' : ','}`;
      return this.found(line, target, 'text', withText(line, `link:${target.includes(' ') ? `pass:c[${target}]` : target}[${role}${line.text.slice(directive.start)}`, directive.start));
    }
    const listed = readAttributeList(attributes.substitute(directive.text));
    if (answer === 'missing') {
      const isDropped = listed.has('optional-option') || (policy === 'drop-line' && !target);
      return this.found(line, target, 'missing', isDropped ? null : { ...withText(line, `Unresolved directive in ${file} - include::${target || directive.target}[${directive.text}]`), file: null });
    }
    const found = { ...answer, isAsciiDoc: holdsDirectives(target), repeat: included.timesOf(answer.file) };
    const isPartial = asksForPart(listed);
    if (isPartial && (spent.searched += answer.content.length) > MAX_SEARCHED_CHARACTERS) return this.found(line, target, this.refuse(), null, { ...NO_FILE, isPartial });
    if (isPartial) this.context.pace.count(answer.content.length / CHARACTERS_SEARCHED_AS_LINE);
    const lines = this.linesFrom(found, listed, isPartial);
    if (lines === null) return this.found(line, target, this.refuse(), null);
    spent.includes++;
    included.add(answer.file, file);
    recorder.open(answer.file, this.context.files.of(answer.content, answer.file), found.repeat, line, attributes);
    this.open(found, lines, listed, line);
    return this.found(line, target, 'read', null, { name: answer.file, repeat: found.repeat, isPartial });
  }

  /** Leaves a file out for the limits of a document. */
  private refuse(): 'unavailable' {
    this.context.spent.refused++;
    return 'unavailable';
  }

  /** The lines an include takes from its file, which are counted, or null where they are too many. */
  private linesFrom({ content, file, isAsciiDoc }: TakenFile, listed: ListedAttributes, isPartial: boolean): readonly SourceLine[] | null {
    const { files, areShort, attributes, spent, mostTaken = Infinity } = this.context;
    if (!isPartial && !canInclude(spent, content.length)) return null;
    let taken: readonly SourceLine[] | null = null;
    const all = (): readonly SourceLine[] => (taken ??= includedLines(content, file, isAsciiDoc, listed, files));
    const isWhole = !isPartial && !listed.has('indent');
    const size = isWhole ? content.length : all().reduce((sum, { text }) => sum + text.length + 1, 0);
    if (!canInclude(spent, size)) return null;
    // A use takes about as much memory as its line, and stands behind a brace.
    const linesAndUses = mostTaken === Infinity ? 0 : all().reduce((sum, { text }) => sum + text.split('{').length, 0);
    if (spent.taken + linesAndUses > mostTaken) return null;
    spent.taken += linesAndUses;
    spent.characters += size;
    // The first paragraph of a man page is the value of attributes.
    const isShort = areShort && isAsciiDoc && !this.mayHaveRows && attributes.doctype !== 'manpage';
    return isShort ? (files.once(JSON.stringify(['short', file, ...listed]), content, () => withoutPlainText(all())) ?? []) : all();
  }

  /** Goes on in an included file. */
  private open({ file, isAsciiDoc, repeat }: TakenFile, taken: readonly SourceLine[], listed: ListedAttributes, line: SourceLine): void {
    let lines = repeat === 0 ? taken : taken.map((included) => ({ ...included, repeat }));
    const depth = textOf(listed, 'depth');
    // What is no number leads no deeper, as 0 does.
    const deepest = depth === undefined ? this.file.maxDepth : Math.min(this.deepest, this.filesAround.length + 1 + Math.max(0, Number.parseInt(depth, 10) || 0));
    const offset = textOf(listed, 'leveloffset');
    if (lines.length > 0 && offset !== undefined) {
      const current = this.context.attributes.get('leveloffset');
      const own = (text: string): SourceLine => ({ text, file: null, number: line.number, from: 0 });
      const entry = { ...own(`:leveloffset: ${offset}`), ...(line.repeat !== undefined && { repeat: line.repeat }), ...(line.file !== null && { within: line.file }) };
      lines = [entry, own(''), ...lines, own(''), own(current === undefined ? ':leveloffset!:' : `:leveloffset: ${current}`)];
    }
    if (lines.length === 0) return;
    this.filesAround.push(this.file);
    this.file = { name: file, repeat, lines, at: 0, back: null, isRead: isAsciiDoc, maxDepth: deepest };
  }

  private found(line: SourceLine, target: string, outcome: IncludeEvent['outcome'], rest: SourceLine | null, { name, repeat, isPartial }: FoundFile = NO_FILE): SourceLine | null {
    const place = placeOf(line);
    if (outcome === 'unavailable' && this.last !== null && MAY_BE_TEXT.test(this.last.text)) this.context.recorder.addDoubtful([this.last]);
    if (place !== null) this.context.recorder.add({ type: 'include', target, file: name, repeat, place, outcome, isPartial, above: this.last !== null && canBeUnderlined(this.last.text) ? placeOf(this.last) : null });
    return rest;
  }
}
