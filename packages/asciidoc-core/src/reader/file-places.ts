import type { SourceLine } from './source-line';
import type { LineKind } from './structure';

/** The kinds of the lines of a file in one of the places where it is included. */
interface FilePlace {
  readonly file: string;
  readonly repeat: number;
  /** By the index of the line; a line without one is what it was before. */
  readonly kinds: Array<LineKind | undefined>;
  /** The index of the first line that was noted, and that of the last. */
  first: number;
  last: number;
  /** Whether the file was opened since the last part was taken, so that all its lines have a kind. */
  readonly isOpened: boolean;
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
  /** Whether these are all lines of the file. */
  readonly isAll: boolean;
}

/**
 * The kinds of the lines of a file nothing was read of yet.
 *
 * @param lines - All of them.
 * @returns A new list.
 */
const kindsAtFirst = (lines: readonly SourceLine[]): LineKind[] => lines.map((line) => (line.text === '' ? 'blank' : 'unread'));

const newPlace = (file: string, repeat: number, kinds: LineKind[] | null): FilePlace => ({ file, repeat, kinds: kinds ?? [], first: Infinity, last: -1, isOpened: kinds !== null });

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
    const index = number - 1;
    place.kinds[index] = kind;
    place.first = Math.min(place.first, index);
    place.last = Math.max(place.last, index);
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
    for (const { file, repeat } of all) if (isOpen(file, repeat)) this.goOnIn(file, repeat);
    return all.flatMap(({ file, repeat, kinds, first, last, isOpened }): PlacePart[] => {
      if (isOpened) return [{ file, repeat, from: 0, kinds, isAll: true }];
      return last === -1 ? [] : [{ file, repeat, from: first, kinds: kinds.slice(first, last + 1), isAll: false }];
    });
  }
}

/** Whether nothing reads a line in one place. */
const isLeftOut = (kind: LineKind | undefined): boolean => kind === undefined || kind === 'skipped' || kind === 'unread';

/** Whether a line is a title in one place, be it on one line or on two. */
export const isOfTitle = (kind: LineKind | undefined): boolean => kind === 'title' || kind === 'underline';

const SHOWN_AS_WRITTEN: ReadonlySet<LineKind | undefined> = new Set(['verbatim', 'passthrough']);
const SAYS_NOTHING: ReadonlySet<LineKind | undefined> = new Set(['blank', 'directive', 'include', 'skipped', 'unread', undefined]);

/** Whether a file is a sample of text in one place, such as one a listing shows. */
const isSample = (kinds: ReadonlyArray<LineKind | undefined>): boolean => kinds.every((kind) => SHOWN_AS_WRITTEN.has(kind) || SAYS_NOTHING.has(kind)) && kinds.some((kind) => SHOWN_AS_WRITTEN.has(kind));

/** Whether a file is a comment in one place, as an include within a comment is one that an example block has around it. */
const isComment = (kinds: ReadonlyArray<LineKind | undefined>): boolean => kinds.every((kind) => kind === 'comment' || SAYS_NOTHING.has(kind)) && kinds.includes('comment');

/** Whether some places show a file as a sample alone. What a block shows as it is written is all in the part with the block. */
export const areSamples = (places: readonly PlacePart[]): boolean =>
  places.every(({ isAll, kinds }) => (isAll && isSample(kinds)) || kinds.every((kind) => SAYS_NOTHING.has(kind))) && places.some(({ kinds }) => isSample(kinds));

/** What the lines of one file are in one place, and how often it was included before. */
type PlaceOfFile = readonly [repeat: number, kinds: LineKind[]];

const lastOf = (places: Iterable<PlaceOfFile>): PlaceOfFile => [...places].toSorted(([one], [other]) => other - one)[0];

/** What the lines of the files are, put together from the parts of a document. */
export class JoinedPlaces {
  /** By file and by how often it was included before. A part of a long document has a few of its places, and those in any order. */
  private readonly files = new Map<string, Map<number, LineKind[]>>();
  private readonly ordered = new Map<string, readonly PlaceOfFile[]>();

  /**
   * Starts with the lines of the document itself.
   *
   * @param document - Its name.
   * @param lines - All its lines, or null where only some parts of it are put together. The other lines have no kind then.
   */
  constructor(document: string, private readonly lines: readonly SourceLine[] | null) {
    if (lines !== null) this.files.set(document, new Map([[0, kindsAtFirst(lines)]]));
  }

  /**
   * Adds what the next part says.
   *
   * @param part - The lines of a file in one place.
   */
  add({ file, repeat, from, kinds, isAll }: PlacePart): void {
    const places = this.files.get(file) ?? new Map<number, LineKind[]>();
    const known = places.get(repeat) ?? [];
    this.files.set(file, places.set(repeat, known));
    if (isAll) known.length = kinds.length;
    for (const [index, kind] of kinds.entries()) if (kind !== undefined && (this.lines === null || from + index < known.length)) known[from + index] = kind;
  }

  /**
   * What each line is, by file: what the place says that {@link firstTimes} has for it. One that no place reads is what
   * it is in the last.
   */
  get kinds(): Map<string, LineKind[]> {
    return new Map([...this.files].map(([file, places]) => {
      const [, last] = lastOf(places);
      return [file, places.size === 1 ? last : last.map((kind, index) => this.placeOf(file, index)?.[1][index] ?? kind)];
    }));
  }

  /** The places of a file from the first one on, but behind the others those that show it as a sample or as a comment. */
  private inOrder(file: string): readonly PlaceOfFile[] {
    const known = this.ordered.get(file);
    if (known !== undefined) return known;
    const all = [...(this.files.get(file) ?? [])].toSorted(([one], [other]) => one - other);
    const isRead = ([, kinds]: PlaceOfFile): boolean => !isSample(kinds) && !isComment(kinds);
    const ordered = all.length < 2 ? all : [...all.filter((place) => isRead(place)), ...all.filter((place) => !isRead(place))];
    this.ordered.set(file, ordered);
    return ordered;
  }

  /** The place that says what a line is: the first one that has it as a title, or else the first one that reads it. */
  private placeOf(file: string, index: number): PlaceOfFile | undefined {
    const inOrder = this.inOrder(file);
    return inOrder.find(([, kinds]) => isOfTitle(kinds[index])) ?? inOrder.find(([, kinds]) => !isLeftOut(kinds[index]));
  }

  /** For each file that is included more than once, the number of the place that says what each of its lines is. */
  get firstTimes(): Map<string, readonly number[]> {
    return new Map([...this.files].flatMap(([file, places]) => {
      const [last, kindsThere] = lastOf(places);
      if (last === 0) return [];
      return [[file, kindsThere.map((_, index) => this.placeOf(file, index)?.[0] ?? 0)] as const];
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
    return first === undefined || isSample(first[1]) ? null : first[0];
  }
}
