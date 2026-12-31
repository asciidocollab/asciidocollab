import type { TextRange } from '../types';
import { mayHoldImage, type AttributeUse, type ImageFolders } from './attribute-uses';
import type { DocumentPart } from './document-parts';
import { mayHoldLinks } from './inline-ids';
import { imagesWritten } from './inline-images';
import { passthroughsIn, rangeAt } from './passthroughs';
import { ownPlaceOf } from './place';
import type { Reading } from './read-options';
import { lastSureLines } from './read-structure';
import { inParts, LINES_IN_STEP, Pace } from './steps';
import { rangesOf, type EntryEvent, type ImageEvent, type MarkupText, type Place, type StructureEvent, type UseEvent } from './structure';
import { type FoundUse, type Folders, ALL_KINDS } from './use-collector';
import { imagesIn } from './uses-written';

const INCLUDE = 'include::';

type Placed = Pick<FoundUse, 'file' | 'line' | 'whole' | 'place'>;

const rangeOf = ({ from, to }: TextRange): TextRange => ({ from, to });

/** Behind what goes on from one place to another, of which nothing counts that stands in another file or copy. */
const endOf = (first: Place, last: Place): number => (last.file === first.file && last.repeat === first.repeat ? last.to : first.to);

const placedAt = (whole: Place, place: TextRange): Placed => ({ file: whole.file, line: whole.line, whole: rangeOf(whole), place: rangeOf(place) });

/** What each use of an attribute is called here. */
const KINDS: Readonly<Record<AttributeUse['kind'], FoundUse['kind']>> = {
  reference: 'reference',
  set: 'definition',
  counter: 'definition',
  condition: 'condition',
};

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

/**
 * Finds the text of a file.
 *
 * @param texts - Those there are, by the names of their files.
 * @param file - The name of the file.
 * @returns The text, which is empty for one that nobody has.
 */
export const textIn = (texts: ReadonlyMap<string, string>, file: string): string => texts.get(file) ?? '';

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
