import { addNamesInValues, decidingLinesOf, namesIn, type DecidingLine } from './deciding-lines';
import { withCharacters } from './entities';
import type { ReadPieces } from './pieces';
import type { ReadOptions } from './read-options';
import { firstThat, listsByKey } from './sorted';
import type { SourceLine } from './source-line';
import type { SkippedRegion } from './structure';

/** The document whose includes are looked at. */
export interface IncludingDocument {
  /** The document in its pieces. */
  readonly read: ReadPieces;
  /** What it is read with. */
  readonly options: ReadOptions;
  /** The conditions it does not meet. */
  readonly leftOut: readonly SkippedRegion[];
  /** All its conditions. Those that are met have no lines. */
  readonly conditions: readonly SkippedRegion[];
  /**
   * The lines of a file as the include has found it that brings it in.
   *
   * @param file - The document or one that a reading includes.
   * @returns None where nothing includes it.
   */
  linesOf(file: string): readonly SourceLine[];
}

/** By the number of its line, the file an include names: empty where there is none, or null where nobody can say. */
type FileByLine = Map<number, string | null>;

/** What the includes can bring that another reading can have more of. */
interface FoundIncludes {
  /** By the file they stand in. */
  readonly files: ReadonlyMap<string, ReadonlyMap<number, string | null>>;
  /** By file, which others include it, of those that an include can bring which the document leaves out. */
  readonly includers: ReadonlyMap<string | null, ReadonlySet<string>>;
  /** The attributes in them, and those the values of these are made of. */
  readonly names: ReadonlySet<string>;
  /** The files that set one of these, and those that include such a file. */
  readonly setters: ReadonlySet<string | null>;
}

/** An include in some file. */
interface FoundTarget {
  readonly target: string;
  readonly from: string;
  /** The attributes in it. */
  readonly uses: readonly string[];
}

const hasAttribute = (target: string): boolean => target.includes('{');

const setsOneOf = ({ sets }: DecidingLine, names: ReadonlySet<string>): boolean => sets.some((name) => names.has(name));

/** Whether what a condition needs is one of some attributes, or is compared with one. */
function asksForAny({ ways }: SkippedRegion, names: ReadonlySet<string>): boolean {
  const asked = ways.flatMap((way) => [...way.keys()]);
  return asked.some((key) => namesIn(key).some((name) => names.has(name)));
}

/** Some files with all that include one of them, be it through others. */
function withIncluders(
  files: Iterable<string | null>,
  includers: FoundIncludes['includers'],
): ReadonlySet<string | null> {
  const found = new Set(files);
  // Those that are added come up here as well.
  for (const file of found) {
    for (const from of includers.get(file) ?? []) found.add(from);
  }
  return found;
}

/** By file, the numbers of the lines that some conditions leave out. */
function linesLeftOut(conditions: readonly SkippedRegion[]): ReadonlyMap<string, ReadonlySet<number>> {
  const numbers = new Map<string, Set<number>>();
  for (const [file, lines] of conditions.flatMap((region) => [...region.lines])) {
    const known = numbers.get(file) ?? new Set();
    for (const line of lines) known.add(line);
    numbers.set(file, known);
  }
  return numbers;
}

/** Goes through the includes the document leaves out, those with an attribute, and all those in the files these name. */
class IncludeSearch {
  private readonly files = new Map<string, FileByLine>();
  private readonly includers = new Map<string | null, Set<string>>();
  private readonly names = new Set<string>();
  /** The lists of names that were added. The lines of one value have the same list. */
  private readonly added = new Set<readonly string[]>();
  /** The text of each file that one of the includes names. */
  private readonly contents = new Map<string, string>();

  constructor(
    private readonly document: IncludingDocument,
    private readonly leftOut: ReadonlyMap<string, ReadonlySet<number>>,
  ) {}

  find(): FoundIncludes {
    const { text, pieces } = this.document.read;
    const included = pieces.flatMap(({ found: { places } }) => places.map(({ file }) => file));
    for (const file of [text.file, ...included]) this.files.set(file, new Map());
    for (const [file, byLine] of this.files) this.lookInDocument(file, byLine);
    // Those that are found on the way come up here as well.
    for (const [file, content] of this.contents) this.lookInFound(file, content);
    const setters = this.names.size === 0 ? new Set<string>() : this.findSetters();
    return { files: this.files, includers: this.includers, names: this.names, setters };
  }

  /** Looks at the includes of a file of the document that can be otherwise in another reading. */
  private lookInDocument(file: string, byLine: FileByLine): void {
    const leftOut = this.leftOut.get(file);
    for (const { number, target, uses } of decidingLinesOf(this.document.linesOf(file))) {
      if (target === null) continue;
      if (uses.length > 0 || leftOut?.has(number) === true) byLine.set(number, this.fileOf({ target, uses, from: file }));
    }
  }

  /** Looks at all includes of a file that another reading can have. */
  private lookInFound(from: string, content: string): void {
    const byLine = this.files.get(from) ?? new Map<number, string | null>();
    this.files.set(from, byLine);
    for (const { number, target, uses } of decidingLinesOf(this.document.read.text.files.of(content, from))) {
      if (target === null) continue;
      const file = this.fileOf({ target, uses, from });
      byLine.set(number, file);
      this.addIncluder(file, from);
    }
  }

  private fileOf({ target, uses, from }: FoundTarget): string | null {
    if (!this.added.has(uses)) {
      for (const name of uses) this.names.add(name);
    }
    this.added.add(uses);
    return hasAttribute(target) ? null : this.look(target, from);
  }

  /** The file a target names, whose text is noted, or nothing where there is none. */
  private look(target: string, from: string): string {
    const answer = this.document.options.resolveInclude?.(withCharacters(target), from, new Set([from]));
    if (typeof answer !== 'object') return '';
    this.contents.set(answer.file, answer.content);
    return answer.file;
  }

  private addIncluder(file: string | null, from: string): void {
    const known = this.includers.get(file);
    if (known === undefined) this.includers.set(file, new Set([from]));
    else known.add(from);
  }

  /** Adds to the names all that their values are made of, and finds the files that set one of them. */
  private findSetters(): ReadonlySet<string | null> {
    // An include with a target that is missing an attribute is read or not by what this one says.
    this.names.add('attribute-missing');
    addNamesInValues(this.names, [...this.files.keys()].flatMap((file) => this.decidingLinesIn(file)));
    this.addIncludesOfDocument();
    const setting = [...this.files.keys()].filter((file) =>
      this.decidingLinesIn(file).some((line) => setsOneOf(line, this.names)),
    );
    // Nobody can say what stands in a file whose name an attribute gives.
    return withIncluders([...setting, null], this.includers);
  }

  private decidingLinesIn(file: string): readonly DecidingLine[] {
    return decidingLinesOf(this.document.linesOf(file));
  }

  /** What the document includes can be left out by another setting, and with it what is set there. */
  private addIncludesOfDocument(): void {
    for (const event of this.document.read.pieces.flatMap(({ found: { events } }) => events)) {
      if (event.type !== 'include' || event.file === null) continue;
      const { file, line } = event.place;
      const byLine = this.files.get(file);
      if (byLine?.has(line) === false) byLine.set(line, event.file);
      this.addIncluder(event.file, file);
    }
  }
}

/** Knows which files the conditions of a document can bring into other readings of it. */
export class OtherIncludes {
  private readonly found: FoundIncludes;
  /** By file, the numbers of the lines that conditions of the document leave out. */
  private readonly leftOut: ReadonlyMap<string, ReadonlySet<number>>;
  /** Which conditions decide about the target of an include. */
  private readonly deciding = new WeakMap<SkippedRegion, boolean>();
  private canVary: boolean | null = null;
  private readonly settingLines = new Map<string, readonly number[]>();
  private leavingOut: ReadonlyMap<string | null, readonly string[]> | null = null;
  /** The file that was asked for last, those that bring it, and which conditions can do so. */
  private asked: {
    readonly file: string;
    readonly bringing: ReadonlySet<string | null>;
    readonly known: WeakMap<SkippedRegion, boolean>;
  } | null = null;

  /**
   * Looks for the includes that another reading can have more of.
   *
   * @param document - The document, whose other files are read for it.
   */
  constructor(private readonly document: IncludingDocument) {
    this.leftOut = linesLeftOut(document.leftOut);
    this.found = new IncludeSearch(document, this.leftOut).find();
  }

  /** Whether an include can name another file than in the document. */
  get hasOtherTargets(): boolean {
    return (this.canVary ??= this.document.conditions.some((region) => this.decidesTarget(region)));
  }

  /**
   * Tells whether a condition can bring a file that the document does not include there.
   *
   * @param file - One that the document or another reading has.
   * @param region - The condition, or null to ask for any of the document.
   * @returns True as well where it can only do so together with another one.
   */
  canInclude(file: string, region: SkippedRegion | null): boolean {
    if (this.asked?.file !== file) {
      this.asked = { file, bringing: withIncluders([file, null], this.found.includers), known: new WeakMap() };
    }
    const { bringing, known } = this.asked;
    if (region === null) return this.hasOtherTargets || this.isLeftOutElsewhere(bringing, file);
    const canInclude = known.get(region) ?? (this.holdsAny(region, bringing, file) || this.decidesTarget(region));
    known.set(region, canInclude);
    return canInclude;
  }

  /** Whether a condition leaves out an include of one of some files, in another file than the one that is asked for. */
  private isLeftOutElsewhere(wanted: ReadonlySet<string | null>, except: string): boolean {
    return [...wanted].some((file) => this.filesWithLeftOut.get(file)?.some((from) => from !== except) === true);
  }

  /**
   * By the file they name, the files with the includes that conditions of the document leave out; under null where nobody
   * can say what one names.
   */
  private get filesWithLeftOut(): ReadonlyMap<string | null, readonly string[]> {
    if (this.leavingOut !== null) return this.leavingOut;
    const includes = [...this.found.files].flatMap(([from, byLine]) =>
      [...byLine].map(([number, file]) => ({ from, number, file })),
    );
    const leftOut = includes.filter(({ from, number }) => this.leftOut.get(from)?.has(number) === true);
    this.leavingOut = listsByKey(leftOut.map(({ file, from }) => [file, from] as const));
    return this.leavingOut;
  }

  /** Whether a condition leaves out an include of one of some files, or one in a file the document does not have. */
  private holdsAny({ lines }: SkippedRegion, wanted: ReadonlySet<string | null>, except: string): boolean {
    return [...lines].some(([from, numbers]) => from !== except && this.hasIncludeOf(wanted, from, numbers));
  }

  private hasIncludeOf(wanted: ReadonlySet<string | null>, from: string, numbers: ReadonlySet<number>): boolean {
    const byLine = this.found.files.get(from);
    if (byLine === undefined) {
      const deciding = decidingLinesOf(this.document.linesOf(from));
      return deciding.some(({ number, target }) => target !== null && numbers.has(number));
    }
    if (byLine.size === 0) return false;
    return [...numbers].some((number) => {
      const file = byLine.get(number);
      return file !== undefined && wanted.has(file);
    });
  }

  /** Whether a condition decides about an attribute in an include, so that it can name another file or other lines. */
  private decidesTarget(region: SkippedRegion): boolean {
    if (this.found.names.size === 0) return false;
    const known = this.deciding.get(region);
    if (known !== undefined) return known;
    const decides = asksForAny(region, this.found.names) || this.setsWithin(region);
    this.deciding.set(region, decides);
    return decides;
  }

  /** Whether one of the lines of a condition sets such an attribute. */
  private setsWithin({ lines, place, end }: SkippedRegion): boolean {
    if (lines.size > 0) return [...lines].some(([file, numbers]) => this.setsInOneOf(file, numbers));
    // The lines of one that is met are those between its ends. One without an end leaves out the include as well.
    if (end === null) return false;
    const setting = this.settingLinesOf(place.file);
    const first = firstThat(setting, (number) => number > place.line);
    return first < setting.length && setting[first] < end.line;
  }

  private setsInOneOf(file: string, numbers: ReadonlySet<number>): boolean {
    const setting = this.settingLinesOf(file);
    return [...numbers].some((number) => setting[firstThat(setting, (one) => one >= number)] === number);
  }

  /** The numbers of the lines of a file that can set an attribute in an include, be it through a file they bring. */
  private settingLinesOf(file: string): readonly number[] {
    const known = this.settingLines.get(file);
    if (known !== undefined) return known;
    const { files, names, setters } = this.found;
    const byLine = files.get(file);
    const bringsSetter = (number: number): boolean => byLine === undefined || setters.has(byLine.get(number) ?? null);
    const setting = decidingLinesOf(this.document.linesOf(file)).filter(
      (line) => setsOneOf(line, names) || (line.target !== null && bringsSetter(line.number)),
    );
    const numbers = setting.map(({ number }) => number);
    this.settingLines.set(file, numbers);
    return numbers;
  }
}
