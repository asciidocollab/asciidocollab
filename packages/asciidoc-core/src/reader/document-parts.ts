import type { AttributeUse } from './attribute-uses';
import type { DocumentAttributes } from './document-attributes';
import type { FileOffset } from './file-offsets';
import { JoinedPlaces, type PlacePart } from './file-places';
import type { SourceLine } from './source-line';
import { isSamePlace, type DocumentStructure, type MarkupText, type Place, type ReadRegion, type SkippedRegion, type StructureEvent } from './structure';

/** An include in an included file whose text is not known, and the one before it. */
export interface UnknownInclude {
  /** The line of the directive. */
  readonly place: Place;
  /** The one above it, or null for the first. */
  readonly before: UnknownInclude | null;
  /** How many there are up to this one. */
  readonly count: number;
}

/** What was found in one part of a document, from one place between two blocks to another. */
export interface DocumentPart extends Pick<
  DocumentStructure,
  'events' | 'markup' | 'blocks' | 'skippedRegions' | 'readRegions' | 'doubtfulLines' | 'hasPreamble' | 'lineCount'
> {
  /** Where the table of contents is to stand; null as well in every part below the header. */
  readonly contentsPlacement: DocumentAttributes['contentsPlacement'];
  /** How many AsciiDoc cells were read, each one as often as it was. */
  readonly cellCount: number;
  /** Whether a macro without an id of its own asks for it. */
  readonly hasContentsMacro: boolean;
  /** Whether a cell has a table of contents of its own. */
  readonly hasContentsInCell: boolean;
  /** Regions in lines that were read once more. The render never comes back to some of them, but another answer may. */
  readonly forgotten: readonly SkippedRegion[];
  /** What the lines are, for each time a file is included. */
  readonly places: readonly PlacePart[];
  /** The level offsets of the files that were opened, or came to their first block. */
  readonly offsets: readonly FileOffset[];
}

/** By how much something stands further down than before. */
export interface Shift {
  /** How many lines were put in above it, less than none where some were taken out. */
  readonly lines: number;
  /** The same for characters. */
  readonly characters: number;
  /** The index in the older text from which on all lines are the same again, further up or down by the shift. */
  readonly below: number;
}

/** The level offset at the top of each file, where it is included first, and which time that is. */
function firstOffsetsIn(parts: readonly DocumentPart[], places: JoinedPlaces): Pick<DocumentStructure, 'levelOffsets' | 'firstRepeats'> {
  const offsets = new Map<string, FileOffset>();
  // A file that waits for its first block at the end of a part comes up again in the next one.
  for (const offset of parts.flatMap((part) => part.offsets)) {
    if (offset.repeat === places.firstOf(offset.file) && offsets.get(offset.file)?.isReached !== true) {
      offsets.set(offset.file, offset);
    }
  }
  return {
    levelOffsets: new Map([...offsets].map(([file, { offset }]) => [file, offset])),
    firstRepeats: new Map([...offsets].map(([file, { repeat }]) => [file, repeat])),
  };
}

/** A number that regions of different files can have in common, but hardly any of one file. */
const spotOf = ({ from, repeat = 0 }: Place): number => from + repeat * 2 ** 26;

/**
 * Finds the regions of some parts.
 *
 * @param parts - What was found, in order.
 * @returns Those of all parts, and those of the lines that were read once more unless they came up again.
 */
export function skippedRegionsIn(parts: ReadonlyArray<Pick<DocumentPart, 'skippedRegions' | 'forgotten'>>): SkippedRegion[] {
  const regions = parts.flatMap((part) => part.skippedRegions);
  const forgotten = parts.flatMap((part) => part.forgotten);
  if (forgotten.length === 0) return regions;
  const bySpot = new Map<number, SkippedRegion[]>();
  const add = (region: SkippedRegion): void => {
    const spot = spotOf(region.place);
    const known = bySpot.get(spot);
    if (known === undefined) bySpot.set(spot, [region]);
    else known.push(region);
  };
  for (const region of regions) add(region);
  for (const region of forgotten) {
    const isAgain = bySpot
      .get(spotOf(region.place))
      ?.some(
        ({ place, lines }) =>
          isSamePlace(place, region.place) && [...region.lines.keys()].every((file) => lines.has(file)),
      );
    if (isAgain === true) continue;
    regions.push(region);
    add(region);
  }
  return regions;
}

function doubtfulLinesIn(parts: readonly DocumentPart[]): Map<string, ReadonlySet<number>> {
  const doubtful = new Map<string, Set<number>>();
  for (const [file, lines] of parts.flatMap((part) => [...part.doubtfulLines])) {
    const known = doubtful.get(file) ?? new Set();
    for (const line of lines) known.add(line);
    doubtful.set(file, known);
  }
  return doubtful;
}

/**
 * Whether the page has a table of contents: only a document with sections gets one, where its header asks for it.
 *
 * @param parts - All of the document.
 */
export function hasContents(parts: readonly DocumentPart[]): boolean {
  if (parts.some((part) => part.hasContentsInCell)) return true;
  const placement = parts.find((part) => part.contentsPlacement !== null)?.contentsPlacement;
  if (
    placement === undefined ||
    !parts.some(({ events }) =>
      events.some((event) => event.type === 'heading' && event.role === 'section' && !event.isNested),
    )
  ) {
    return false;
  }
  return placement === 'auto' || parts.some((part) => (placement === 'macro' ? part.hasContentsMacro : part.hasPreamble));
}

/** How many characters take about as long as a line that is read. */
export const CHARACTERS_AS_LINE = 400;

/** How many lines take as long as what comes on top of the lines of an AsciiDoc cell, which is a document of its own. */
export const LINES_AS_CELL = 5;

/**
 * How much longer some parts take for the AsciiDoc cells in them.
 *
 * @param parts - What was found.
 * @returns A number of lines.
 */
export const workOfCells = (parts: readonly Pick<DocumentPart, 'cellCount'>[]): number =>
  LINES_AS_CELL * parts.reduce((sum, { cellCount }) => sum + cellCount, 0);

/** How many lines take as long as some parts. A use of an attribute takes about as long as a line. */
function workIn(parts: readonly DocumentPart[], lines: readonly SourceLine[], lineCount: number): number {
  let [uses, characters] = [0, 0];
  for (const { text } of lines) characters += text.length;
  for (const { events, markup } of parts) {
    for (const event of events) {
      if (event.type === 'use') uses += event.uses.length;
    }
    for (const text of markup) uses += text.uses?.length ?? 0;
  }
  return Math.max(lineCount, uses, characters / CHARACTERS_AS_LINE) + workOfCells(parts);
}

/**
 * Puts the parts of a document together.
 *
 * @param file - The name of the document.
 * @param lines - All its own lines; null where these are only some parts of it.
 * @param parts - What was found, from the first line to the last.
 * @param end - The attributes behind the last one, and whether a limit was reached.
 * @returns The structure of all of it.
 */
export function joinDocument(
  file: string,
  lines: readonly SourceLine[] | null,
  parts: readonly DocumentPart[],
  end: Pick<DocumentStructure, 'attributes' | 'shownAttributes' | 'isLimited'>,
): { readonly lines: JoinedPlaces['kinds'] } & DocumentStructure {
  const places = new JoinedPlaces(file, lines);
  const lineCount = parts.reduce((sum, part) => sum + part.lineCount, lines?.length ?? 0);
  for (const place of parts.flatMap((part) => part.places)) places.add(place);
  return {
    lines: places.kinds,
    firstTimes: places.firstTimes,
    ...firstOffsetsIn(parts, places),
    hasPreamble: parts.some((part) => part.hasPreamble),
    hasContents: hasContents(parts),
    events: parts.flatMap((part) => part.events),
    markup: parts.flatMap((part) => part.markup),
    blocks: parts.flatMap((part) => part.blocks),
    skippedRegions: skippedRegionsIn(parts),
    readRegions: parts.flatMap((part) => part.readRegions),
    doubtfulLines: doubtfulLinesIn(parts),
    ...end,
    lineCount,
    work: workIn(parts, lines ?? [], lineCount),
  };
}

/**
 * A line of the document itself, some lines further down. One of an included file stays as it is.
 *
 * @param line - Where it stood before.
 * @param file - The name of the document.
 * @param shift - How far it has moved.
 */
export const movedLine = (line: SourceLine, file: string, { lines, characters }: Shift): SourceLine =>
  line.file === file && line.repeat === undefined
    ? { ...line, number: line.number + lines, from: line.from + characters }
    : line;

/** Moves what stands in one file. */
class Mover {
  constructor(private readonly file: string, private readonly shift: Shift) {}

  /** A region that is still open can have started above all that has moved. */
  place(place: Place): Place {
    const { lines, characters, below } = this.shift;
    if (place.file !== this.file || place.repeat !== undefined || place.line <= below) return place;
    return { ...place, line: place.line + lines, from: place.from + characters, to: place.to + characters };
  }

  placeOrNone(place: Place | null): Place | null {
    return place && this.place(place);
  }

  event(event: StructureEvent): StructureEvent {
    const place = this.place(event.place);
    switch (event.type) {
      case 'entry': {
        return { ...event, place, namePlace: this.place(event.namePlace), end: this.place(event.end) };
      }
      case 'include': {
        return { ...event, place, above: this.placeOrNone(event.above) };
      }
      case 'image': {
        return { ...event, place, targetPlace: this.place(event.targetPlace) };
      }
      case 'use': {
        return { ...event, place, end: this.place(event.end), uses: this.uses(event.uses) };
      }
      default: {
        return { ...event, place };
      }
    }
  }

  text(text: MarkupText): MarkupText {
    const lines = text.lines.map((line) => ({ ...line, place: this.place(line.place), source: movedLine(line.source, this.file, this.shift) }));
    return { ...text, lines, ...(text.uses && { uses: this.uses(text.uses) }) };
  }

  private uses(uses: readonly AttributeUse[]): readonly AttributeUse[] {
    return uses.map((use) => ({ ...use, place: this.place(use.place), namePlace: this.place(use.namePlace) }));
  }

  lines(lines: ReadonlyMap<string, ReadonlySet<number>>): ReadonlyMap<string, ReadonlySet<number>> {
    return new Map([...lines].map(([file, numbers]) => [file, file === this.file ? new Set([...numbers].map((line) => line + this.shift.lines)) : numbers]));
  }

  skipped(region: SkippedRegion): SkippedRegion {
    return { ...region, place: this.place(region.place), end: this.placeOrNone(region.end), lines: this.lines(region.lines) };
  }
}

/**
 * A region with other lines above it.
 *
 * @param region - Where it stood before.
 * @param file - The name of the document.
 * @param shift - How far it has moved.
 */
export function movedRegion<Region extends Pick<ReadRegion, 'place' | 'end'>>(region: Region, file: string, shift: Shift): Region {
  const mover = new Mover(file, shift);
  return { ...region, place: mover.place(region.place), end: mover.placeOrNone(region.end) };
}

/**
 * The same part of a document with other lines above it.
 *
 * @param part - What was found when it was read.
 * @param file - The name of the document. What stands in included files has not moved.
 * @param shift - How far it has moved since.
 * @returns A new part, whose places are those of now.
 */
export function movedPart(part: DocumentPart, file: string, shift: Shift): DocumentPart {
  const mover = new Mover(file, shift);
  return {
    ...part,
    events: part.events.map((event) => mover.event(event)),
    markup: part.markup.map((text) => mover.text(text)),
    blocks: part.blocks.map((block) => ({ ...block, opening: mover.place(block.opening), closing: mover.placeOrNone(block.closing) })),
    skippedRegions: part.skippedRegions.map((region) => mover.skipped(region)),
    forgotten: part.forgotten.map((region) => mover.skipped(region)),
    readRegions: part.readRegions.map((region) => movedRegion(region, file, shift)),
    doubtfulLines: mover.lines(part.doubtfulLines),
    places: part.places.map((place) => (place.file === file && place.repeat === 0 ? { ...place, from: place.from + shift.lines } : place)),
  };
}
