import type { BodyState } from './block-reader';
import type { DocumentAttributes } from './document-attributes';
import { movedLine, movedRegion, type Shift, type UnknownInclude } from './document-parts';
import type { FileOffset } from './file-offsets';
import { readRegionOf, type IncludedFile, type OpenFile, type OpenRegion } from './preprocessor';
import { isSameLine, type SourceLine } from './source-line';
import type { RecordedState } from './structure-recorder';

/** All that decides how the lines below a place between two blocks are read. */
export interface Mark extends BodyState {
  /** The index of the line of the document that is read next, or whose include has brought that line. */
  readonly from: number;
  /** The document itself, without its lines, which can be others by now. */
  readonly document: OpenFile;
  /** The files that are open in it, of which the last one is read. */
  readonly files: readonly OpenFile[];
  /** The regions that are open. */
  readonly regions: readonly OpenRegion[];
  /** The line right above. */
  readonly last: SourceLine | null;
  /** The line that is read next, where it was looked at already. */
  readonly held: SourceLine | null;
  /** The attributes as conditions see them. */
  readonly attributes: DocumentAttributes;
  /** The file that was included last, and all others behind it. */
  readonly included: IncludedFile | null;
  /** What was found above and is not settled yet. */
  readonly recorded: RecordedState;
}

/** Whether two lists that grow at their end are the same. */
function isSameChain<Link extends { readonly before: Link | null; readonly count: number }>(
  one: Link | null,
  other: Link | null,
  isSameLink: (one: Link, other: Link) => boolean,
): boolean {
  if (one?.count !== other?.count) return false;
  let [left, right] = [one, other];
  while (left !== right && left !== null && right !== null) {
    if (!isSameLink(left, right)) return false;
    [left, right] = [left.before, right.before];
  }
  return true;
}

const isSameInclude = (one: IncludedFile, other: IncludedFile): boolean => one.file === other.file && one.from === other.from;

const isSameUnknown = ({ place: one }: UnknownInclude, { place: other }: UnknownInclude): boolean =>
  one.file === other.file && one.from === other.from && one.repeat === other.repeat;

const isSameOffset = (one: FileOffset, other: FileOffset): boolean =>
  one.file === other.file && one.repeat === other.repeat && one.offset === other.offset && one.around === other.around;

const areSameItems = <Item>(
  one: readonly Item[],
  other: readonly Item[],
  isSame: (one: Item, other: Item) => boolean,
): boolean => one.length === other.length && one.every((item, index) => isSame(item, other[index]));

/** Whether the same lines are left of a file. */
function isSameTail({ lines, at }: OpenFile, { lines: others }: OpenFile): boolean {
  if (lines === others) return true;
  return lines.length === others.length && lines.every((line, index) => index < at || isSameLine(line, others[index]));
}

/** Whether the rest of a file is the same. What was read of it does not matter any more. */
function isSameRest(one: OpenFile, other: OpenFile): boolean {
  if (one.name !== other.name || one.repeat !== other.repeat || one.at !== other.at) return false;
  return one.isRead === other.isRead && one.maxDepth === other.maxDepth && isSameTail(one, other);
}

/** Tells the open regions of two texts apart. Those that leave lines out are never open at a mark. */
function keyOfRegion(region: OpenRegion): string {
  const read = readRegionOf(region);
  return JSON.stringify([region.target, read?.place, [...(read?.opposite ?? [])]]);
}

const isSameRegion = (one: OpenRegion, other: OpenRegion): boolean => keyOfRegion(one) === keyOfRegion(other);

const isSameRecorded = (one: RecordedState, other: RecordedState): boolean =>
  one.hasUnknown === other.hasUnknown &&
  isSameChain(one.unknown, other.unknown, isSameUnknown) &&
  areSameItems(one.waiting, other.waiting, isSameOffset);

/** Whether two marks stand at the same line of the document, with the same lines around it. */
function isSameSpot(one: Mark, other: Mark): boolean {
  if (one.from !== other.from || one.document.at !== other.document.at) return false;
  if (one.document.isRead !== other.document.isRead) return false;
  return isSameLine(one.held, other.held) && isSameLine(one.last, other.last);
}

/** Whether the files and regions that are open at two marks go on in the same way, and what was found above is the same. */
const isSameAround = (one: Mark, other: Mark): boolean =>
  isSameChain(one.included, other.included, isSameInclude) &&
  isSameRecorded(one.recorded, other.recorded) &&
  areSameItems(one.files, other.files, isSameRest) &&
  areSameItems(one.regions, other.regions, isSameRegion);

/** A document can have very many attributes, which are gone through only where all of them may be the same. */
const haveSameAttributes = (one: Mark, other: Mark): boolean =>
  one.attributes.maybeSameAs(other.attributes) &&
  one.shown.maybeSameAs(other.shown) &&
  one.attributes.isSameAs(other.attributes) &&
  one.shown.isSameAs(other.shown);

/**
 * Whether the same lines below two marks are read in the same way.
 *
 * @param one - A mark that stands where it does in the text of now.
 * @param other - Another one.
 * @returns False as soon as one thing differs.
 */
export function isSameMark(one: Mark, other: Mark): boolean {
  if (!isSameSpot(one, other)) return false;
  if (!one.introductions.isSameAs(other.introductions) || !one.preamble.isSameAs(other.preamble)) return false;
  return isSameAround(one, other) && haveSameAttributes(one, other);
}

/** Where the document and the files in it stand. */
type PlaceOfMark = Pick<Mark, 'files'> & { readonly document: Pick<OpenFile, 'at'> };

/**
 * Tells marks apart by their place alone.
 *
 * @param mark - Where the document and the files in it stand.
 * @returns A text two marks of one document have in common only where they stand at the same place.
 */
export function placeKeyOf({ document, files }: PlaceOfMark): string {
  const places = files.map(({ name, repeat, at }) => `${name}\t${repeat}\t${at}`);
  return [document.at, ...places].join('\n');
}

/**
 * Whether a place comes no sooner than another one, in readings with other answers of the same text.
 *
 * @param one - The place that is asked for.
 * @param other - The one it is compared with.
 * @returns False as well where nobody can say, because one line includes another file in each reading.
 */
export function isAtOrBehind(one: Pick<Mark, 'document' | 'files' | 'held'>, other: Pick<Mark, 'document' | 'files' | 'held'>): boolean {
  if (one.document.at !== other.document.at) return one.document.at > other.document.at;
  for (const [index, { name, repeat, at }] of other.files.entries()) {
    const file = one.files.at(index);
    // Behind the include that the other place is in.
    if (file === undefined) return true;
    if (file.name !== name || file.repeat !== repeat) return false;
    if (file.at !== at) return file.at > at;
  }
  // The line that is held is still to be read.
  return one.files.length === other.files.length && (one.held === null || other.held !== null);
}

/**
 * The same mark with other lines above it.
 *
 * @param mark - Where it stood before.
 * @param file - The name of the document.
 * @param shift - How far it has moved since.
 */
export function movedMark(mark: Mark, file: string, shift: Shift): Mark {
  const { from, document, regions, held, last } = mark;
  return {
    ...mark,
    from: from + shift.lines,
    document: { ...document, at: document.at + shift.lines },
    regions: regions.map((region) => ({ ...region, noted: region.noted && movedRegion(region.noted, file, shift) })),
    held: held && movedLine(held, file, shift),
    last: last && movedLine(last, file, shift),
  };
}

/**
 * The same mark with the lines of newer texts, where the files that are open in it have changed further up. Otherwise
 * each piece that is kept would keep another version of its file in memory.
 *
 * @param mark - One that is kept.
 * @param newer - By the lines of a file, those to put in their place.
 * @returns The mark itself where none of its files is among them.
 */
export function withNewerLines(mark: Mark, newer: ReadonlyMap<readonly SourceLine[], readonly SourceLine[]>): Mark {
  if (!mark.files.some(({ lines }) => newer.has(lines))) return mark;
  return { ...mark, files: mark.files.map((file) => ({ ...file, lines: newer.get(file.lines) ?? file.lines })) };
}

/** A file, and how often a document includes it. */
export interface Until {
  /** Its name. */
  readonly file: string;
  /** How many of its includes are read. */
  readonly times: number;
}

/**
 * Counts how often a file was included.
 *
 * @param included - The last include there was, from which all others can be reached.
 * @param file - The name of the file.
 */
export function timesIncluded(included: Mark['included'], file: string): number {
  let count = 0;
  for (let one = included; one !== null; one = one.before) {
    if (one.file === file) count++;
  }
  return count;
}

/**
 * Whether nothing of a file is read below a place, if the document includes it no more often than that.
 *
 * @param place - A place between two blocks.
 * @param timesSoFar - How often the file was included above it.
 * @param until - The file.
 * @returns False as well where the line that is read next is one of the file.
 */
export const isBehind = ({ held, files }: Pick<Mark, 'held' | 'files'>, timesSoFar: number, { file, times }: Until): boolean =>
  timesSoFar >= times && held?.file !== file && !files.some(({ name, at, lines }) => name === file && at < lines.length);
