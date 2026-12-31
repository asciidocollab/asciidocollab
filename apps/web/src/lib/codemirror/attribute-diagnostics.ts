import { Text } from '@codemirror/state';
import { countsOnlyInHeader, firstThat, isComparison, type ConditionAnswers, type FoundUse, type LineKind, type Place, type Reading } from '@asciidocollab/asciidoc-core';
import { groupBy, type Diagnostic } from '@asciidocollab/shared';
import type { ProjectSymbolIndex } from './asciidoc-symbol-index';
import type { OpenText, Surroundings } from './book-readings';
import { touchableRange } from './asciidoc-symbol-at-cursor';

/** Attributes of AsciiDoc of which nobody is told that they have no value: a document shows them where there is one. */
const BUILTIN_ATTRIBUTES = new Set([
  'doctitle', 'author', 'email', 'revnumber', 'revdate', 'toc', 'toclevels', 'sectnums',
  'icons', 'source-highlighter', 'imagesdir', 'idprefix', 'idseparator', 'docname',
  'docfile', 'docdir', 'backend', 'doctype', 'leveloffset', 'sectnumlevels', 'experimental',
  'nofooter', 'stylesheet', 'linkcss', 'last-update-label', 'version-label',
]);

/** A condition that compares values. It is there for an attribute that may have none. */
const COMPARISON = /^\u{FEFF}?ifeval::/u;

/** After how many references something else may run. */
const REFERENCES_IN_STEP = 100;

/** How many entries above and below a reference are asked under which conditions they would give it a value. */
const MOST_ENTRIES = 20;

/** The title of a document, which a chapter that is also read by itself has. */
const DOCUMENT_TITLE = /^[=#][ \t]/;

const ABOVE_TITLE: ReadonlySet<LineKind> = new Set(['blank', 'comment', 'attributes', 'entry', 'directive', 'skipped', 'include']);

const NO_CONDITION: ConditionAnswers = new Map();

/** Which of two places comes first in the document, less than 0 for the first one. No line has an include and an entry. */
function inOrder(one: readonly number[], other: readonly number[]): number {
  const at = one.findIndex((number, index) => number !== other[index]);
  return one[at] - other[at];
}

/** How many conditions are named. More of them are met together where a file has very many. */
const MAX_NAMED = 4;

function asSentence(answers: readonly Asked[]): string {
  const named = answers.slice(0, MAX_NAMED).map(([name, answer]) => {
    if (typeof answer === 'string' && answer !== '') return `"${name}" is "${answer}"`;
    const [asComparison, asName] = answer === false ? ['does not hold', 'not set'] : ['holds', 'set'];
    // The text of an `ifeval` has its own quotes.
    return isComparison(name) ? `${name} ${asComparison}` : `"${name}" is ${asName}`;
  });
  return [...named, ...(answers.length > MAX_NAMED ? ['more conditions are met'] : [])].join(' and ');
}

const asKey = ([name, answer]: Asked): string => `${name} ${answer}`;

/** Finds how many places stand above another one, in a list of them in their order. */
const countAbove = (places: readonly PlaceInBook[], at: readonly number[]): number => firstThat(places, ({ key }) => !(inOrder(key, at) < 0));

/** What a condition asks for: an attribute or a comparison, and what is to be found there. */
type Asked = readonly [name: string, answer: boolean | string];

/** Whether what is found is what was asked for: an attribute that is to have one value is set as well. */
const isAnswer = (found: boolean | string | undefined, asked: boolean | string): boolean => found === asked || (asked === true && typeof found === 'string');

const isMetBy = ([name, answer]: Asked, others: ConditionAnswers): boolean => isAnswer(others.get(name), answer);

/** Whether both can be met together, as far as they say it themselves. */
const canMeetBoth = (one: ConditionAnswers, other: ConditionAnswers): boolean => [...one].every(([name, answer]) => {
  const found = other.get(name);
  return found === undefined || isAnswer(found, answer) || isAnswer(answer, found);
});

/** Where an attribute is set or unset, with what says where that stands in the document. */
interface PlaceInBook {
  readonly place: FoundUse;
  /** The numbers of the lines with the includes that lead to its file, then its own line and its offset. */
  readonly key: readonly number[];
  /** What the conditions around it ask for. */
  readonly conditions: ConditionAnswers;
}

/** Where a name is set or unset, in the order of the document. */
interface OrderedPlaces {
  readonly all: readonly PlaceInBook[];
  /** Those where it is set, by the first thing the conditions around them ask for. */
  readonly byCondition: ReadonlyMap<string, readonly PlaceInBook[]>;
}

/** What is said of a place, and how much that matters. */
type Reason = Pick<Diagnostic, 'message' | 'severity'>;

/** Says of names in a file why they have no value although something sets them. */
class MissingValues {
  /** Where each name is set or unset, by the name in small letters. */
  private readonly places: ReadonlyMap<string, readonly FoundUse[]>;
  /** The same in the order of the document. */
  private readonly ordered = new Map<string, OrderedPlaces>();
  /** Those that are seen with some conditions met, by these and the name. The readings keep one object for each. */
  private readonly seen = new Map<ConditionAnswers, Map<string, ReadonlyArray<readonly PlaceInBook[]>>>();
  /** How the lines are read of the files that were asked about. */
  private readonly readings = new Map<string, ReadonlyMap<number, Reading>>();

  constructor(private readonly index: ProjectSymbolIndex, private readonly file: string, uses: readonly FoundUse[], private readonly lines: readonly string[], private readonly around: Surroundings) {
    // The other files are as they were indexed, and this one as it is now.
    const others = around.isAlone ? [] : [...index.definitions].flatMap(([other, definitions]) => (other === file ? [] : definitions));
    this.places = groupBy([...uses, ...others].filter(({ kind }) => kind === 'definition'), ({ name }) => name.toLowerCase());
  }

  /**
   * Finds the reason for each reference.
   *
   * @param uses - References without a value.
   * @returns What there is to say of them, after some steps.
   */
  *reasonsInSteps(uses: readonly FoundUse[]): Generator<void, Diagnostic[]> {
    const findings: Diagnostic[] = [];
    // The other files can be many, and each has its own conditions.
    const names = new Set(uses.map(({ name }) => name.toLowerCase()));
    for (const { file, isInDocument } of [...uses, ...[...names].flatMap((name) => this.places.get(name) ?? [])]) {
      if (isInDocument || this.readings.has(file)) continue;
      this.readings.set(file, yield* this.around.readingsInSteps(file));
      yield;
    }
    for (const [count, use] of uses.entries()) {
      if (count % REFERENCES_IN_STEP === REFERENCES_IN_STEP - 1) yield;
      const reason = this.reasonFor(use);
      if (reason !== null) findings.push({ ...reason, range: use.whole, code: 'undefined-attribute' });
    }
    return findings;
  }

  private reasonFor(use: FoundUse): Reason | null {
    const { name } = use;
    const key = name.toLowerCase();
    if (this.places.get(key)?.some(({ value }) => value !== null) !== true) {
      // Braces in code need no attribute.
      return this.index.names.has(key) || this.around.code.has(use.line) ? null : { severity: 'warning', message: `Undefined attribute: ${name}` };
    }
    const own = this.conditionsAround(use);
    const at = this.keyOf(use);
    // A text above that nobody has read yet can set it.
    if (this.around.isUnsure || own === null || at === null || COMPARISON.test(this.lines[use.line - 1])) return null;
    const nearest = this.nearestTo(at, key, own);
    if (nearest !== null) {
      const why = this.onlyWhere(nearest, use) ?? (inOrder(nearest.key, at) < 0 ? this.setAbove(nearest) : this.setBelow(nearest, at));
      return { severity: 'warning', message: `"${name}" has no value here${why}.` };
    }
    const said = this.reasonUnder(own, at, use);
    return said === null ? null : { severity: 'info', message: `"${name}" ${said}.` };
  }

  /** Finds the last place above another one where a name is set for those who read that one, or else the first below it. */
  private nearestTo(at: readonly number[], name: string, own: ConditionAnswers): PlaceInBook | null {
    const lists = this.seenWith(own, name).map((places) => ({ places, count: countAbove(places, at) }));
    const [above] = lists.flatMap(({ places, count }) => places.slice(Math.max(0, count - 1), count)).toSorted((one, other) => inOrder(other.key, one.key));
    const [below] = lists.flatMap(({ places, count }) => places.slice(count, count + 1)).toSorted((one, other) => inOrder(one.key, other.key));
    return above ?? below ?? null;
  }

  /** Lists the places where a name is set for everybody, and those for which some conditions have to be met that are. */
  private seenWith(own: ConditionAnswers, name: string): ReadonlyArray<readonly PlaceInBook[]> {
    const names = this.seen.get(own) ?? new Map<string, ReadonlyArray<readonly PlaceInBook[]>>();
    this.seen.set(own, names);
    const known = names.get(name);
    if (known !== undefined) return known;
    const { byCondition } = this.inOrderOf(name);
    const isSeen = ({ conditions }: PlaceInBook): boolean => conditions === own || [...conditions].every((asked) => isMetBy(asked, own));
    // What asks for a value finds what only needs the name.
    const asked = [...own].flatMap(([one, answer]): Asked[] => (typeof answer === 'string' ? [[one, answer], [one, true]] : [[one, answer]]));
    const some = asked.flatMap((one) => byCondition.get(asKey(one)) ?? []).filter((place) => isSeen(place));
    const lists = [byCondition.get('') ?? [], some.toSorted((one, other) => inOrder(one.key, other.key))];
    names.set(name, lists);
    return lists;
  }

  private inOrderOf(name: string): OrderedPlaces {
    const known = this.ordered.get(name);
    if (known !== undefined) return known;
    const places = (this.places.get(name) ?? []).flatMap((place) => {
      const conditions = this.conditionsAround(place);
      const key = this.keyOf(place);
      return conditions === null || key === null ? [] : [{ place, key, conditions }];
    });
    const all = places.toSorted((one, other) => inOrder(one.key, other.key));
    const ordered = { all, byCondition: groupBy(all.filter(({ place }) => place.value !== null), ({ conditions: [first] }) => (first === undefined ? '' : asKey(first))) };
    this.ordered.set(name, ordered);
    return ordered;
  }

  /**
   * Says under which conditions a name would have a value: that of the nearest entry above, or else what the first one
   * below asks for. Null where no entry close by could be seen from there.
   */
  private reasonUnder(own: ConditionAnswers, at: readonly number[], use: FoundUse): string | null {
    const places = this.inOrderOf(use.name.toLowerCase()).all;
    const count = countAbove(places, at);
    const formats = this.index.book.formatsFor(own);
    const canBeSeen = ({ place, conditions }: PlaceInBook): boolean => place.value !== null && canMeetBoth(conditions, own) && this.index.book.formatsFor(conditions).some((format) => formats.includes(format));
    const above = places.slice(Math.max(0, count - MOST_ENTRIES), count);
    const isTakenAway = ({ place: { file, line }, conditions: met }: PlaceInBook, index: number): boolean => {
      const readings = [use, { file, line }].map((one) => this.readings.get(one.file)?.get(one.line));
      // One that the document has as it is can stand where something is not set.
      const isSkipped = ({ place }: PlaceInBook): boolean => place.isInDocument && readings.some((reading) => reading?.lines.get(place.file)?.[place.line - 1] === 'skipped');
      return above.slice(index + 1).some((other) => other.place.value === null && !isSkipped(other) && [...other.conditions].every((asked) => isMetBy(asked, own) || isMetBy(asked, met)));
    };
    const nearest = above.findLast((place, index) => canBeSeen(place) && !isTakenAway(place, index));
    const found = nearest ?? places.slice(count, count + MOST_ENTRIES).find((place) => canBeSeen(place));
    if (found === undefined) return null;
    const missing = [...found.conditions].filter((asked) => !isMetBy(asked, own));
    const isInPdfOnly = missing.every(([asked, answer]) => !this.index.book.formatsFor(new Map([[asked, answer]])).includes('page'));
    const line = this.lineOf(found.place);
    const elsewhere = this.onlyWhere(found, use);
    if (elsewhere !== null) return `has no value here${elsewhere}`;
    if (isInPdfOnly) return nearest === undefined ? `has no value here: ${line} sets it further down, in the PDF only` : `has a value in the PDF only: ${line} sets it there`;
    return `has no value here: ${line} sets it${nearest === undefined ? ' further down' : ''} if ${asSentence(missing)}`;
  }

  /** Says where an entry stands that another condition leaves out where a use is read than one it asks for, or null without one. */
  private onlyWhere({ place: entry, key, conditions }: PlaceInBook, { file, line }: FoundUse): string | null {
    const isAboveEntry = (place: Place): boolean => {
      const at = this.keyOf({ ...place, place });
      return at !== null && inOrder(at, key) < 0;
    };
    const isAskedFor = (way: ConditionAnswers): boolean => [...way].every((asked) => isMetBy(asked, conditions));
    const reading = this.readings.get(file)?.get(line);
    if (reading === undefined) return null;
    // A file that it does not include at all has no lines there, and stands where its include does.
    const leavesOut = ({ place, end, lines }: Reading['skippedRegions'][number]): boolean =>
      lines.get(entry.file)?.has(entry.line) ?? (!reading.lines.has(entry.file) && isAboveEntry(place) && !(end && isAboveEntry(end)));
    const region = reading.skippedRegions.find((one) => leavesOut(one) && !one.ways.some((way) => isAskedFor(way)));
    return region ? `: ${this.lineOf(entry)} sets it only where ${region.ways.map((way) => asSentence([...way])).join(' or ')}` : null;
  }

  /** What the conditions around a use ask for, or null where nothing can show it. */
  private conditionsAround({ file, line, isInDocument }: FoundUse): ConditionAnswers | null {
    return isInDocument ? NO_CONDITION : this.readings.get(file)?.get(line)?.answers ?? null;
  }

  /** Where a use stands in the order of the document, or null where that is not known. */
  private keyOf({ file, line, place }: Pick<FoundUse, 'file' | 'line' | 'place'>): readonly number[] | null {
    const path = this.around.pathTo(file);
    return path && [...path, line, place.from];
  }

  private setAbove({ place }: PlaceInBook): string {
    return `, although ${this.lineOf(place)} sets it`;
  }

  private setBelow({ place, key }: PlaceInBook, at: readonly number[]): string {
    if (place.file === this.file) return `: it is set further down, in line ${place.line}`;
    const isInFileAround = key.length < at.length && key.slice(0, -2).every((number, index) => number === at[index]);
    return isInFileAround ? `: ${this.pathOf(place.file)} sets it further down, in line ${place.line}` : `: ${this.pathOf(place.file)} sets it, and comes later in the book`;
  }

  /** Names a place for those who have the file open. */
  private lineOf({ file, line }: FoundUse): string {
    return file === this.file ? `line ${line}` : this.pathOf(file);
  }

  private pathOf(file: string): string {
    return this.index.pathOf(file) ?? file;
  }
}

/**
 * Finds up to which line a file has a header of its own. A chapter can have one for those who read it by itself, and
 * nobody has to be told that the book does not take it.
 *
 * @returns The number of the last line of it, or 0 where the file has none.
 */
function lastLineOfHeader(lines: readonly string[], kinds: readonly LineKind[]): number {
  const title = kinds.findIndex((kind) => !ABOVE_TITLE.has(kind));
  if (title === -1 || !DOCUMENT_TITLE.test(lines[title])) return 0;
  const end = lines.findIndex((line, index) => index > title && line.trim() === '');
  return end === -1 ? lines.length : end;
}

/** Whether a reference has nothing that stands for it, and the author may not know. */
const isWithoutValue = ({ kind, name, value, isShown, isSetInPdf }: FoundUse): boolean =>
  kind === 'reference' && value === null && isShown && !isSetInPdf && !BUILTIN_ATTRIBUTES.has(name.toLowerCase());

/**
 * Finds the attributes of a file that have no value where they are used, and the entries that have no effect where they
 * stand.
 *
 * @param index - The project.
 * @param text - The file with its text, which can be newer than the one that was indexed.
 * @param isUnsure - Whether nobody knows yet what the files are that it includes.
 * @returns What there is to say, after some steps.
 */
export function* attributeDiagnosticsInSteps(index: ProjectSymbolIndex, text: OpenText, isUnsure: boolean): Generator<void, Diagnostic[]> {
  const { file, content } = text;
  const uses = yield* index.book.attributesInSteps(text);
  const missing = uses.filter((use) => isWithoutValue(use));
  const idle = uses.filter(({ kind, name, isInBody }) => kind === 'definition' && isInBody && countsOnlyInHeader(name));
  if (missing.length + idle.length === 0) return [];
  const lines = content.split('\n');
  const around = yield* index.book.surroundingsInSteps(text);
  const isWaiting = isUnsure && around.kinds.includes('include');
  const findings = yield* new MissingValues(index, file, uses, lines, { ...around, isUnsure: around.isUnsure || isWaiting })
    // An include that names nothing for want of a value is told of already.
    .reasonsInSteps(missing.filter(({ line }) => !around.unresolved.has(line)));
  if (idle.length === 0) return findings;
  const written = Text.of(lines);
  const header = file === index.book.root ? 0 : lastLineOfHeader(lines, around.kinds);
  return [...findings, ...idle.filter(({ line }) => line > header).map((use): Diagnostic => ({
    severity: 'info', message: `"${use.name}" counts only in the header, above the first blank line.`, range: touchableRange(written, use), code: 'attribute-without-effect',
  }))];
}
