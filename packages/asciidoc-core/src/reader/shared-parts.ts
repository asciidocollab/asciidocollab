import { skippedRegionsIn, type DocumentPart } from './document-parts';
import { isShown, kindIn, type PlacePart } from './file-places';
import { mayHoldIds } from './inline-ids';
import { keyOf } from './read-structure';
import type { KeepOfPart } from './setting-reading';
import { listsByKey } from './sorted';
import { isSamePlace, type LineKind, type MarkupText, type Place, type SkippedRegion, type StructureEvent } from './structure';

/** What a line is in which a cross reference is none. */
export const NOT_READ_AS_TEXT: ReadonlySet<LineKind | undefined> = new Set(['verbatim', 'passthrough', 'comment']);

/** What a reading has to say only of lines that it is the first to show. */
const ONLY_FOR_OWN_LINES: ReadonlySet<StructureEvent['type']> = new Set(['unclosed', 'use', 'image']);

/**
 * What some parts say about the lines of a file.
 *
 * @param parts - Those of one reading.
 * @param file - The name of the file.
 */
export const placesIn = (parts: readonly DocumentPart[], file: string): readonly PlacePart[] =>
  parts.flatMap(({ places }) => places.filter((place) => place.file === file));

/** Whether two regions leave out the same. A file that one reading includes further up has the same places in other lines around it. */
function areSameLines({ lines: one }: SkippedRegion, { lines: other }: SkippedRegion): boolean {
  if (one.size !== other.size) return false;
  return [...one].every(([file, lines]) => {
    const others = other.get(file);
    return others?.size === lines.size && [...lines].every((line) => others.has(line));
  });
}

/** Whether the same is enough for two regions, which it is not where one of its names is set in one reading only. */
const isMetAlike = ({ ways: one }: SkippedRegion, { ways: other }: SkippedRegion): boolean =>
  one.length === other.length && one.every((way, index) => keyOf(way) === keyOf(other[index]));

const isSameRegion = (one: SkippedRegion, other: SkippedRegion): boolean =>
  isSamePlace(one.place, other.place) && isMetAlike(one, other) && areSameLines(one, other);

/** The lines that some parts of the document do not show as text. A part that includes a file often asks for the same ones each time. */
class LinesNotShown {
  private readonly places = new Map<string, readonly PlacePart[]>();
  private readonly known = new Map<string, Map<number, boolean>>();

  constructor(private readonly parts: readonly DocumentPart[]) {}

  hasLineOf({ file, line }: Place): boolean {
    const lines = this.known.get(file) ?? new Map<number, boolean>();
    this.known.set(file, lines);
    const isNotShown = lines.get(line) ?? this.isNotShown(file, line);
    lines.set(line, isNotShown);
    return isNotShown;
  }

  private isNotShown(file: string, line: number): boolean {
    const places = this.places.get(file) ?? placesIn(this.parts, file);
    this.places.set(file, places);
    const kind = kindIn(places, line);
    return !isShown(kind) || NOT_READ_AS_TEXT.has(kind);
  }
}

/**
 * Takes out of a part of a reading what the document has as well: the texts of the lines it shows, unless they can hold
 * an id, and the regions that come up there too.
 *
 * @param part - What the reading has found.
 * @param beside - What the document has there.
 * @returns What only the reading has.
 */
export const withoutShared: KeepOfPart = (part, beside) => {
  const own = new LinesNotShown(beside);
  const shared = listsByKey(skippedRegionsIn(beside).map((region) => [region.place.from, region] as const));
  const isNew = (region: SkippedRegion): boolean =>
    shared.get(region.place.from)?.some((one) => isSameRegion(one, region)) !== true;
  const isKept = ({ lines }: MarkupText): boolean => lines.some(({ place, text }) => own.hasLineOf(place) || mayHoldIds(text));
  return {
    ...part,
    events: part.events.filter(({ type, place }) => !ONLY_FOR_OWN_LINES.has(type) || own.hasLineOf(place)),
    markup: part.markup.filter((text) => isKept(text)),
    blocks: part.blocks.filter(({ opening }) => own.hasLineOf(opening)),
    readRegions: part.readRegions.filter(({ place }) => own.hasLineOf(place)),
    skippedRegions: part.skippedRegions.filter((region) => isNew(region)),
    forgotten: part.forgotten.filter((region) => isNew(region)),
  };
};
