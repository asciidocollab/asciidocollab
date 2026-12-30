import type { DocumentPart } from './document-parts';
import type { SettingReading, SharedPieces } from './setting-readings';
import { firstThat } from './sorted';
import type { HeadingEvent } from './structure';

/** A title and the ids the render gives it. */
export interface NamedHeading {
  /** The title. */
  readonly heading: HeadingEvent;
  /** One for each time the render reads it, none where it gives no id. */
  readonly names: readonly string[];
  /** Whether nothing above it has its id: only then the render knows it by its text (`Document.resolveId`). */
  readonly isFirst: boolean;
}

/** What another reading of a document names. */
export interface SettingHeadings {
  /** The titles in what it has beside the document. */
  readonly own: readonly NamedHeading[];
  /** Titles of the document that it numbers otherwise, as something above them takes other ids. */
  readonly renamed: readonly NamedHeading[];
  /** The pieces of the document whose titles have the names they have there. */
  readonly shared: readonly SharedPieces[];
  /** The texts blocks and anchors can be named by, but for those in the pieces above. */
  readonly references: readonly string[];
}

/** What takes an id, or may. */
type PartEvents = Pick<DocumentPart, 'events'>;

/** A number that was put behind an id, and how many ids were taken before. */
interface GivenNumber {
  readonly number: number;
  readonly above: number;
}

/** The ids that are taken, from the first line on (`Section.generateId`). */
class TakenIds {
  /** In the order they were taken since the start; one can come up again. */
  order: string[] = [];
  /** By id and separator, the numbers that were given since the start. */
  readonly numbers = new Map<string, GivenNumber[]>();
  private readonly ids = new Set<string>();
  /** Whether the id of the last anchor was taken above it as well. */
  private isRepeated = false;
  /** How many of the ids of the document are taken as well. */
  private count = 0;
  /** The texts blocks and anchors can be named by. Only what has its id first is known by one. */
  references: string[] = [];

  constructor(private readonly document: DocumentNames | null) {}

  /** Starts where the document has taken so many ids, and nothing else is taken. */
  startAt(count: number): void {
    this.order = [];
    this.numbers.clear();
    this.ids.clear();
    this.count = count;
  }

  /** Whether the ids since the start are those the document takes from there up to another place. */
  isLikeDocument(count: number): boolean {
    return this.count + this.order.length === count && this.order.every((id, index) => id === this.document?.order[this.count + index]);
  }

  private has(id: string): boolean {
    return this.ids.has(id) || (this.document?.hasTaken(id, this.count) ?? false);
  }

  private take(id: string): void {
    this.order.push(id);
    this.ids.add(id);
  }

  /** Goes on through a part, and gives the names of its titles. */
  read({ events }: PartEvents): NamedHeading[] {
    return events.flatMap((event) => {
      if (event.type === 'heading') {
        const isFirst = event.id === null || (event.id === this.order.at(-1) ? !this.isRepeated : !this.has(event.id));
        const names = this.namesOf(event);
        this.isRepeated = true;
        return [{ heading: event, names, isFirst }];
      }
      if ((event.type === 'anchor' || event.type === 'taken') && event.id !== '') {
        const isRepeated = this.has(event.id);
        if (event.reference && !isRepeated && (event.type === 'taken' || event.isTarget)) this.references.push(event.reference);
        // Only an anchor above a title is that of the title itself.
        this.isRepeated = isRepeated || event.type === 'taken';
        this.take(event.id);
      }
      return [];
    });
  }

  /** The names of a title, which are taken from then on. */
  private namesOf({ role, id, madeId, copies, isNested }: HeadingEvent): string[] {
    // That of the document has none but the anchor above it, which is taken already. The title of a cell is not shown with it.
    if (role === 'document') return id && !isNested ? [id] : [];
    if (id !== null) {
      if (id === '') return [];
      this.take(id);
      return [id];
    }
    if (madeId === null) return [];
    const made = Array.from({ length: copies }, () => {
      const name = this.has(madeId.id) ? this.numbered(madeId.id + madeId.separator) : madeId.id;
      // An empty id is taken as well, but only by a title that starts no section.
      if (name !== '' || role === 'discrete') this.take(name);
      return name;
    });
    return made.filter((name) => name !== '');
  }

  private numbered(start: string): string {
    const given = this.numbers.get(start) ?? [];
    // Those below the last number are all taken.
    let number = (given.at(-1)?.number ?? this.document?.lastNumber(start, this.count) ?? 1) + 1;
    while (this.has(`${start}${number}`)) number++;
    given.push({ number, above: this.order.length });
    this.numbers.set(start, given);
    return `${start}${number}`;
  }
}

/** The names of the titles of a document, and in which order their ids are taken. One whose id is taken gets a number behind it. */
export class DocumentNames {
  /** For each part of the document, its titles in the order the render reads them. */
  readonly byPart: ReadonlyArray<readonly NamedHeading[]>;
  /** The same for the texts blocks and anchors can be named by. */
  readonly referencesByPart: ReadonlyArray<readonly string[]>;
  /** The ids that are taken, in order; one can come up again. */
  readonly order: readonly string[];
  /** For each part of the document, how many of them are taken above it. */
  private readonly counts: number[] = [];
  /** By id, how many are taken above it. */
  private first: Map<string, number> | null = null;
  private readonly numbers: ReadonlyMap<string, readonly GivenNumber[]>;

  /**
   * Gives the names.
   *
   * @param parts - All parts of the document.
   */
  constructor(parts: readonly PartEvents[]) {
    const taken = new TakenIds(null);
    const references: string[][] = [];
    this.byPart = parts.map((part) => {
      this.counts.push(taken.order.length);
      const headings = taken.read(part);
      references.push(taken.references);
      taken.references = [];
      return headings;
    });
    this.referencesByPart = references;
    this.counts.push(taken.order.length);
    this.order = taken.order;
    this.numbers = taken.numbers;
  }

  /** The titles in all its files, in the order the render reads them. */
  get headings(): readonly NamedHeading[] {
    return this.byPart.flat();
  }

  /**
   * Whether an id is taken at a place.
   *
   * @param id - With the number behind it, if it has one.
   * @param count - How many ids are taken above that place.
   */
  hasTaken(id: string, count: number): boolean {
    // From the last one on, so that the first one that has an id stays.
    this.first ??= new Map(this.order.map((taken, index) => [taken, index] as const).toReversed());
    return (this.first.get(id) ?? Infinity) < count;
  }

  /**
   * Finds the last number that was put behind an id above a place.
   *
   * @param start - The id with the separator.
   * @param count - How many ids are taken above that place.
   * @returns The number, or undefined where there is none yet.
   */
  lastNumber(start: string, count: number): number | undefined {
    const given = this.numbers.get(start) ?? [];
    const behind = firstThat(given, ({ above }) => above >= count);
    return behind === 0 ? undefined : given[behind - 1].number;
  }

  /**
   * Names the titles of another reading of the document.
   *
   * @param reading - The reading, as far as it has come.
   * @param parts - The parts of the document.
   * @returns The titles, told apart by whether the document has them with the same names.
   */
  headingsIn({ way }: Pick<SettingReading, 'way'>, parts: readonly PartEvents[]): SettingHeadings {
    const taken = new TakenIds(this);
    const own: NamedHeading[] = [];
    const renamed: NamedHeading[] = [];
    const shared: SharedPieces[] = [];
    for (const one of way) {
      if ('piece' in one) {
        for (const named of taken.read(one.piece.found)) own.push(named);
        continue;
      }
      // Where nothing above gives another id, all below in the document has the names it has there.
      if (taken.isLikeDocument(this.counts[one.from])) {
        taken.startAt(this.counts[one.to]);
        shared.push(one);
      } else for (const part of parts.slice(one.from, one.to)) for (const named of taken.read(part)) renamed.push(named);
    }
    return { own, renamed, shared, references: taken.references };
  }
}

/**
 * Names the titles of a document.
 *
 * @param structure - The reading.
 * @returns The titles in all its files, in the order the render reads them.
 */
export const namesOfHeadings = (structure: PartEvents): readonly NamedHeading[] => new DocumentNames([structure]).headings;
