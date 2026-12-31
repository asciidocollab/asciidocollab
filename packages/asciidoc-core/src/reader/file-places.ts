import type { SourceLine } from './source-line';
import type { LineKind } from './structure';

/** The kinds of the lines of a file in one of the places where it is included. */
interface FilePlace {
  readonly file: string;
  readonly repeat: number;
  /** From the first line that was noted to the last; a line without one is what it was before. */
  readonly kinds: Array<LineKind | undefined>;
  /** The index of the first line that was noted. */
  from: number;
  /** What all its lines are at first, where the file was opened since the last part was taken. */
  readonly atFirst: readonly LineKind[] | null;
}

/** What a part of a document says about the lines of a file in one place. */
export interface PlacePart {
  /** The name of the file. */
  readonly file: string;
  /** How often it was included before. */
  readonly repeat: number;
  /** The index of the first line with a kind. */
  readonly from: number;
  /** The kinds from that line on. Where there is none, a part above says it. */
  readonly kinds: ReadonlyArray<LineKind | undefined>;
  /** What all lines of the file are where nothing reads them, if the part has all that is read of it in this place. */
  readonly atFirst: readonly LineKind[] | null;
}

/** What is known by file already: a book can take a line or two from a large file very often. */
const AT_FIRST = new WeakMap<readonly SourceLine[], readonly LineKind[]>();

/**
 * The kinds of the lines of a file nothing was read of yet.
 *
 * @param lines - All of them.
 * @returns One list for all places of the file.
 */
function kindsAtFirst(lines: readonly SourceLine[]): readonly LineKind[] {
  const known = AT_FIRST.get(lines) ?? lines.map((line) => (line.text === '' ? 'blank' : 'unread'));
  AT_FIRST.set(lines, known);
  return known;
}

const newPlace = (file: string, repeat: number, atFirst: readonly LineKind[] | null): FilePlace => ({ file, repeat, kinds: [], from: 0, atFirst });

/** Notes what the line at an index is. */
function note(place: FilePlace, index: number, kind: LineKind): void {
  if (place.kinds.length === 0) place.from = index;
  if (index < place.from) {
    place.kinds.unshift(...Array.from<undefined>({ length: place.from - index }));
    place.from = index;
  }
  place.kinds[index - place.from] = kind;
}

/**
 * What the line at an index is in one place.
 *
 * @param place - What was found out about it.
 * @param index - That of a line of the file.
 * @returns What was noted, or else what it is at first where the file was opened in this part.
 */
function kindAt({ kinds, from, atFirst }: Pick<PlacePart, 'kinds' | 'from' | 'atFirst'>, index: number): LineKind | undefined {
  const noted = index < from ? undefined : kinds.at(index - from);
  return noted ?? atFirst?.at(index);
}

/** Notes what the lines of all files are, for each time a file is included. */
export class FilePlaces {
  /** By file, in the order of its places. */
  private readonly places = new Map<string, Array<FilePlace | undefined>>();
  /** The places that were made since the last part was taken, in order. */
  private readonly opened: FilePlace[] = [];

  /** How many files were opened since the last part was taken, to go back to. */
  get openedCount(): number {
    return this.opened.length;
  }

  /**
   * Makes room for the lines of a file.
   *
   * @param file - The name its lines carry.
   * @param lines - All of them.
   * @param repeat - How often the file was included before.
   */
  open(file: string, lines: readonly SourceLine[], repeat: number): void {
    if (this.places.get(file)?.[repeat] !== undefined) return;
    const place = newPlace(file, repeat, kindsAtFirst(lines));
    this.add(place);
    this.opened.push(place);
  }

  /**
   * Goes on in a file that a part above has opened.
   *
   * @param file - Its name.
   * @param repeat - How often it was included before.
   */
  goOnIn(file: string, repeat: number): void {
    this.add(newPlace(file, repeat, null));
  }

  private add(place: FilePlace): void {
    const places = this.places.get(place.file) ?? [];
    places[place.repeat] = place;
    this.places.set(place.file, places);
  }

  /**
   * Notes what a line is, over what it was taken for before.
   *
   * @param line - One of a file that was opened; nothing is noted for any other.
   * @param kind - What it is.
   */
  mark({ file, number, repeat = 0 }: SourceLine, kind: LineKind): void {
    const place = file === null ? undefined : this.places.get(file)?.[repeat];
    if (place === undefined) return;
    note(place, number - 1, kind);
  }

  /**
   * Forgets the files that were opened last.
   *
   * @param count - How many to keep.
   */
  goBackTo(count: number): void {
    for (const { file } of this.opened.splice(count)) {
      const places = this.places.get(file);
      places?.pop();
      if (places?.length === 0) this.places.delete(file);
    }
  }

  /**
   * Hands over what was noted since the last time.
   *
   * @param isOpen - Whether lines of a file may still come in one of its places.
   * @returns What was found out about each place.
   */
  take(isOpen: (file: string, repeat: number) => boolean): PlacePart[] {
    // A list has gaps where the places above are in other parts, and as many as the file was included before.
    const all = [...this.places.values()].flatMap((places) => Object.values(places).filter((place) => place !== undefined));
    this.places.clear();
    this.opened.length = 0;
    for (const { file, repeat } of all) {
      if (isOpen(file, repeat)) this.goOnIn(file, repeat);
    }
    return all.filter(({ kinds, atFirst }) => atFirst !== null || kinds.length > 0);
  }
}

/** Whether a line is read as part of the text. */
export const isShown = (kind: LineKind | undefined): boolean => kind !== undefined && kind !== 'skipped' && kind !== 'unread';

/** What a line of a file is in some places: what the last one says that reads it. */
export function kindIn(places: readonly PlacePart[], line: number): LineKind | undefined {
  let found: LineKind | undefined;
  for (const place of places) {
    const kind = kindAt(place, line - 1);
    if (isShown(kind) || !isShown(found)) found = kind ?? found;
  }
  return found;
}

/** Whether a line is a title in one place, be it on one line or on two. */
export const isOfTitle = (kind: LineKind | undefined): boolean => kind === 'title' || kind === 'underline';

const SHOWN_AS_WRITTEN: ReadonlySet<LineKind | undefined> = new Set(['verbatim', 'passthrough']);
const SAYS_NOTHING: ReadonlySet<LineKind | undefined> = new Set(['blank', 'directive', 'include', 'skipped', 'unread', undefined]);

/** Whether a file is a sample of text in one place, such as one a listing shows. */
const isSample = (kinds: ReadonlyArray<LineKind | undefined>): boolean =>
  kinds.every((kind) => SHOWN_AS_WRITTEN.has(kind) || SAYS_NOTHING.has(kind)) &&
  kinds.some((kind) => SHOWN_AS_WRITTEN.has(kind));

/** Whether a file is a comment in one place, as an include within a comment is one that an example block has around it. */
const isComment = (kinds: ReadonlyArray<LineKind | undefined>): boolean =>
  kinds.every((kind) => kind === 'comment' || SAYS_NOTHING.has(kind)) && kinds.includes('comment');

/** Whether some places show a file as a sample alone. What a block shows as it is written is all in the part with the block. */
export function areSamples(places: readonly PlacePart[]): boolean {
  const saysNothing = ({ kinds }: PlacePart): boolean => kinds.every((kind) => SAYS_NOTHING.has(kind));
  const isWholeSample = ({ atFirst, kinds }: PlacePart): boolean => atFirst !== null && isSample(kinds);
  return places.every((place) => isWholeSample(place) || saysNothing(place)) && places.some(({ kinds }) => isSample(kinds));
}

const lastOf = (places: Iterable<FilePlace>): FilePlace => [...places].toSorted((one, other) => other.repeat - one.repeat)[0];

/** What the lines of a file are in one place. Those that nothing says anything about are left out where only some parts are known. */
function allKinds({ atFirst, from, kinds }: FilePlace): LineKind[] {
  const all = [...(atFirst ?? [])];
  for (const [at, kind] of kinds.entries()) {
    if (kind !== undefined) all[from + at] = kind;
  }
  return all;
}

/** By line, the first place that reads it, for the lines that are blank: such a line is one before anything reads it. */
function readBlankLines(inOrder: readonly FilePlace[]): Array<FilePlace | undefined> {
  const kinds = inOrder.at(0)?.atFirst ?? [];
  const readerOf = (index: number): FilePlace | undefined => inOrder.find((place) => isShown(kindAt(place, index)));
  return kinds.map((kind, index) => (kind === 'blank' ? readerOf(index) : undefined));
}

/** Whether a kind says more of a line than the place that decided so far: the first title does, or else the first text. */
function decidesOver(before: FilePlace | undefined, index: number, kind: LineKind | undefined): boolean {
  if (before === undefined) return isShown(kind);
  return isOfTitle(kind) && !isOfTitle(kindAt(before, index));
}

/** What the lines of the files are, put together from the parts of a document. */
export class JoinedPlaces {
  /** By file and by how often it was included before. A part of a long document has a few of its places, and those in any order. */
  private readonly files = new Map<string, Map<number, FilePlace>>();
  private readonly ordered = new Map<string, readonly FilePlace[]>();
  private readonly deciding = new Map<string, ReadonlyArray<FilePlace | undefined>>();

  /**
   * Starts with the lines of the document itself.
   *
   * @param document - Its name.
   * @param lines - All its lines, or null where only some parts of it are put together. The other lines have no kind then.
   */
  constructor(document: string, lines: readonly SourceLine[] | null) {
    if (lines !== null) this.files.set(document, new Map([[0, newPlace(document, 0, kindsAtFirst(lines))]]));
  }

  /**
   * Adds what the next part says.
   *
   * @param part - The lines of a file in one place.
   */
  add({ file, repeat, from, kinds, atFirst }: PlacePart): void {
    const places = this.files.get(file) ?? new Map<number, FilePlace>();
    const place = places.get(repeat) ?? newPlace(file, repeat, atFirst);
    this.files.set(file, places.set(repeat, place));
    const end = (place.atFirst?.length ?? Infinity) - from;
    for (const [index, kind] of kinds.entries()) {
      if (kind !== undefined && index < end) note(place, from + index, kind);
    }
  }

  /**
   * What each line is, by file: what the place says that {@link firstTimes} has for it. One that no place reads is what
   * it is in the last.
   */
  get kinds(): Map<string, LineKind[]> {
    return new Map([...this.files].map(([file, places]) => {
      const last = allKinds(lastOf(places.values()));
      if (places.size === 1) return [file, last];
      const deciding = this.placesOf(file);
      return [file, last.map((kind, index) => (deciding[index] && kindAt(deciding[index], index)) ?? kind)];
    }));
  }

  /** The places of a file from the first one on, but behind the others those that show it as a sample or as a comment. */
  private inOrder(file: string): readonly FilePlace[] {
    const known = this.ordered.get(file);
    if (known !== undefined) return known;
    const all = [...(this.files.get(file)?.values() ?? [])].toSorted((one, other) => one.repeat - other.repeat);
    const isRead = ({ kinds }: FilePlace): boolean => !isSample(kinds) && !isComment(kinds);
    const ordered = all.length < 2 ? all : [...all.filter((place) => isRead(place)), ...all.filter((place) => !isRead(place))];
    this.ordered.set(file, ordered);
    return ordered;
  }

  /** By line, the place that says what it is: the first one that has it as a title, or else the first one that reads it. */
  private placesOf(file: string): ReadonlyArray<FilePlace | undefined> {
    const known = this.deciding.get(file);
    if (known !== undefined) return known;
    const inOrder = this.inOrder(file);
    const all = readBlankLines(inOrder);
    for (const place of inOrder) {
      for (const [at, kind] of place.kinds.entries()) {
        const index = place.from + at;
        if (decidesOver(all[index], index, kind)) all[index] = place;
      }
    }
    this.deciding.set(file, all);
    return all;
  }

  /** For each file that is included more than once, the number of the place that says what each of its lines is. */
  get firstTimes(): Map<string, readonly number[]> {
    return new Map([...this.files].flatMap(([file, places]) => {
      const last = lastOf(places.values());
      if (last.repeat === 0) return [];
      const deciding = this.placesOf(file);
      return [[file, allKinds(last).map((_, index) => deciding[index]?.repeat ?? 0)] as const];
    }));
  }

  /**
   * Finds the place that says how a file starts.
   *
   * @param file - Its name.
   * @returns How often it was included before the first place that shows it as more than a sample, or null without any.
   */
  firstOf(file: string): number | null {
    const first = this.inOrder(file).at(0);
    return first === undefined || isSample(first.kinds) ? null : first.repeat;
  }
}
