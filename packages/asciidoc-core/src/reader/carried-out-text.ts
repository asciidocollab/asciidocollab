import { takenByMacros } from './anchor-labels';
import type { UseTaker, WrittenUse } from './attribute-uses';
import type { DocumentAttributes } from './document-attributes';
import { passthroughsIn, rangeAt, type Passthroughs } from './passthroughs';
import { listsOfQuotes } from './quotes';
import { replacedReferences, type PartFinder } from './replaced-references';
import type { SourceLine } from './source-line';
import type { Pace } from './steps';
import type { Range } from './stretches';
import type { Substitution } from './substitutions';

/** What takes the uses in a text and the time it takes. */
export interface ReplacingInLines {
  /**
   * Takes a use in a text.
   *
   * @param use - The next one.
   * @param line - Where it is.
   */
  readonly note?: (use: WrittenUse, line: SourceLine) => void;
  /** Called where the render comes to the images of the text. */
  readonly atImages?: UseTaker['atImages'];
  /** Counts the lines, for a pause where there are many. */
  readonly pace?: Pace;
}

/**
 * Takes a use in a text.
 *
 * @param use - The next one.
 * @param line - Where it is.
 * @param start - Where the line starts in the text.
 */
type NoteInText = (use: WrittenUse, line: SourceLine, start: number) => void;

/** The lines that are dropped, each with where it starts and ends in the text. */
type DroppedLines = Map<SourceLine, Range>;

/** Finds the part among some stretches of a text. */
const partIn = (ranges: readonly Range[]): PartFinder => (at) => {
  const part = rangeAt(ranges, at);
  return part === -1 ? null : part;
};

const isIn = (ranges: readonly Range[], at: number): boolean => rangeAt(ranges, at) !== -1;

const inOrder = (ranges: readonly Range[]): readonly Range[] => ranges.toSorted(([one], [other]) => one - other);

/** Drops the lines as well that a passthrough joins to one that is dropped, by going over the break between them. */
function dropAllJoined(lines: readonly SourceLine[], dropped: DroppedLines, isInPassthrough: (at: number) => boolean): void {
  let joined: Array<readonly [SourceLine, Range]> = [];
  let start = 0;
  for (const line of lines) {
    const end = start + line.text.length + 1;
    joined.push([line, [start, end]]);
    start = end;
    if (isInPassthrough(end - 1)) continue;
    const isDropped = joined.some(([one]) => dropped.has(one));
    for (const [one, range] of isDropped ? joined : []) dropped.set(one, range);
    joined = [];
  }
}

/** Replaces the references in one text, part by part in the order Asciidoctor comes to them. */
class CarriedOutText {
  private readonly text: string;
  private readonly isCompatible: boolean;
  private readonly passthroughs: Passthroughs;
  /** Which of the steps replaces references, or -1 where none does. */
  private readonly attributesStep: number;
  /** Whether macros are read ahead of the references in the text. */
  private readonly areMacrosFirst: boolean;

  constructor(
    private readonly attributes: DocumentAttributes,
    private readonly lines: readonly SourceLine[],
    private readonly steps: readonly Substitution[],
    private readonly options: ReplacingInLines,
  ) {
    this.text = lines.map((line) => line.text).join('\n');
    this.isCompatible = attributes.has('compat-mode');
    const hasMacros = steps.includes('macros');
    this.passthroughs = hasMacros ? passthroughsIn(this.text, this.isCompatible) : { all: [], replaced: [], read: [], lists: [], around: this.text };
    this.attributesStep = steps.indexOf('attributes');
    this.areMacrosFirst = hasMacros && steps.indexOf('macros') < this.attributesStep;
  }

  *linesLeft(): Generator<void, readonly SourceLine[]> {
    const { lines, attributes, options, areMacrosFirst } = this;
    const quoted = this.listsOfQuotes();
    const lists = quoted.length === 0 ? this.passthroughs.lists : inOrder([...this.passthroughs.lists, ...quoted]);
    const again = yield* this.replaceInLists(lists, quoted);
    if (areMacrosFirst) options.atImages?.(attributes);
    const dropped = yield* this.replaceAround(lists, again);
    if (!areMacrosFirst) options.atImages?.(attributes);
    yield* this.replaceInPassthroughs(dropped);
    return dropped.size === 0 ? lines : lines.filter((line) => !dropped.has(line));
  }

  /** The lists in front of the marks of quotes, where they go with these ahead of the text. */
  private listsOfQuotes(): readonly Range[] {
    const quotesStep = this.steps.indexOf('quotes');
    const areQuotesFirst = quotesStep !== -1 && (this.attributesStep === -1 || quotesStep < this.attributesStep);
    return areQuotesFirst ? listsOfQuotes(this.passthroughs.around, this.isCompatible) : [];
  }

  /**
   * Replaces the references in the lists in front of marks.
   *
   * @param lists - All of them.
   * @param quoted - Those in front of quotes. What has no value in such a list stays there, and is looked up again with the text.
   * @returns Where the braces of those stand that are looked up again.
   */
  private *replaceInLists(lists: readonly Range[], quoted: readonly Range[]): Generator<void, ReadonlySet<number>> {
    const again = new Set<number>();
    if (lists.length === 0) return again;
    const { note } = this.options;
    const isKept = this.attributesStep !== -1 && this.attributes.missingPolicy === 'keep';
    yield* this.replaceIn(partIn(lists), this.attributes, (use, line, start) => {
      const at = start + use.from;
      if (isKept && use.kind === 'reference' && use.value === undefined && isIn(quoted, at)) again.add(at);
      else note?.(use, line);
    });
    return again;
  }

  /** Replaces the references in the text around passthroughs and lists, and finds the lines that are dropped for one of them. */
  private *replaceAround(lists: readonly Range[], again: ReadonlySet<number>): Generator<void, DroppedLines> {
    if (this.attributesStep === -1) return new Map();
    const { all } = this.passthroughs;
    const taken = this.areMacrosFirst ? takenByMacros(this.text) : [];
    const isApart = (at: number): boolean => isIn(all, at) || isIn(taken, at) || (!again.has(at) && isIn(lists, at));
    const dropped = yield* this.replaceIn((at) => (isApart(at) ? null : 0), this.attributes, this.options.note);
    if (dropped.size > 0 && all.length > 0) dropAllJoined(this.lines, dropped, (at) => isIn(all, at));
    return dropped;
  }

  /** Replaces the references in passthroughs. What one sets comes last, and what is dropped in it leaves the line around it. */
  private *replaceInPassthroughs(dropped: DroppedLines): Generator<void, void> {
    const { replaced } = this.passthroughs;
    if (replaced.length === 0) return;
    const { note } = this.options;
    const droppedRanges = inOrder([...dropped.values()]);
    // A passthrough goes with the line it starts on.
    const isLeftOut = ([from]: Range): boolean => isIn(droppedRanges, from);
    const left = replaced.filter((range) => isLeftOut(range));
    if (left.length > 0 && note !== undefined) {
      yield* this.replaceIn(partIn(left), this.attributes.copy(), (use, line) => { note({ ...use, isLeftOut: true }, line); });
    }
    const read = replaced.filter((range) => !isLeftOut(range));
    if (read.length > 0) yield* this.replaceIn(partIn(read), this.attributes, note);
  }

  /** Goes over the parts of the text that are asked for, and gives the lines that are dropped. */
  private *replaceIn(partAt: PartFinder, attributes: DocumentAttributes, note: NoteInText | undefined): Generator<void, DroppedLines> {
    const { pace } = this.options;
    const dropped: DroppedLines = new Map();
    let start = 0;
    for (const line of this.lines) {
      const from = start;
      start += line.text.length + 1;
      if (!line.text.includes('{')) continue;
      pace?.count();
      if (pace?.isDue() === true) yield;
      let uses = 0;
      const noteInLine = note && ((use: WrittenUse): void => {
        // A line is counted with its first one, and can have very many.
        if (uses++ > 0) pace?.count();
        note(use, line, from);
      });
      const shown = replacedReferences(line.text, attributes, { missing: attributes.missingPolicy, partAt: (at) => partAt(from + at), note: noteInLine });
      if (shown === null) dropped.set(line, [from, start]);
    }
    return dropped;
  }
}

/**
 * Replaces the references in a text, also those in its passthroughs, and carries out each `{set:}` and counter in it.
 *
 * @param attributes - What the text sees and changes.
 * @param lines - The whole text.
 * @param steps - What is done to it. Passthroughs belong to the step for macros.
 * @param options - What takes the uses in it.
 * @returns The lines that are not dropped, after a pause where there are many.
 */
export function* carriedOut(
  attributes: DocumentAttributes,
  lines: readonly SourceLine[],
  steps: readonly Substitution[],
  options: ReplacingInLines,
): Generator<void, readonly SourceLine[]> {
  if (lines.every((line) => !line.text.includes('{'))) return lines;
  return yield* new CarriedOutText(attributes, lines, steps, options).linesLeft();
}
