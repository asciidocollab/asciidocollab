import type { ValueLayer } from './attribute-values';
import type { DocumentPart } from './document-parts';
import type { DocumentText } from './document-text';
import type { Piece } from './piece-run';
import type { KnownPieces } from './pieces';
import type { SourceLine } from './source-line';

/** About how many bytes things take, rather too many than too few: a character of any text can take two. */
const BYTES = { character: 2, line: 120, name: 60, object: 250, piece: 1200 };

/** Counts things once, however many others lead to them. */
class Counter {
  bytes = 0;
  private readonly seen = new Set<object>();

  constructor(private readonly known: WeakMap<object, number>) {}

  /** Adds a thing, whose size never changes. */
  add<Thing extends object>(thing: Thing, sizeOf: (thing: Thing) => number): void {
    if (this.seen.has(thing)) return;
    this.seen.add(thing);
    const size = this.known.get(thing) ?? sizeOf(thing);
    this.known.set(thing, size);
    this.bytes += size;
  }
}

const sum = <Item>(items: Iterable<Item>, sizeOf: (item: Item) => number): number => {
  let all = 0;
  for (const item of items) all += sizeOf(item);
  return all;
};

const sizeOfLines = (lines: readonly SourceLine[]): number => sum(lines, ({ text }) => BYTES.line + BYTES.character * text.length);

const sizeOfText = ({ content, all }: DocumentText): number => BYTES.character * content.length + sizeOfLines(all);

const sizeOfLayer = (layer: ValueLayer): number => sum(layer, ([, value]) => BYTES.name + BYTES.character * (value?.length ?? 0));

/**
 * About how many bytes a part of a document takes.
 *
 * @param part - What was found in it.
 */
export const sizeOfPart = ({ events, skippedRegions, forgotten, places }: DocumentPart): number =>
  BYTES.object * events.length + sum([...skippedRegions, ...forgotten], ({ lines }) => 4 * BYTES.object + sum(lines.values(), ({ size }) => BYTES.name * size))
  + sum(places, ({ kinds }) => BYTES.object + 8 * kinds.length);

const sizeOfPiece = ({ asked, looked }: Piece): number => BYTES.piece + BYTES.object * asked.length + BYTES.name * looked.size;

/** What was measured already. */
const SIZES = new WeakMap<object, number>();

/**
 * Says how much memory the pieces of some readings take, of which those of a server keep nothing but their sections.
 *
 * @param readings - The readings, which can share pieces and what these lead to.
 * @returns About how many bytes, without the texts of the files they include.
 */
export function heldBy(readings: readonly KnownPieces[]): number {
  const counter = new Counter(SIZES);
  for (const { text, pieces } of readings) {
    counter.add(text, sizeOfText);
    for (const piece of pieces) {
      counter.add(piece, sizeOfPiece);
      counter.add(piece.found, sizeOfPart);
      if (piece.start === null) continue;
      for (const { shared } of [piece.start.attributes, piece.start.shown]) {
        for (const layer of shared) counter.add(layer, sizeOfLayer);
      }
      for (const { lines } of piece.start.files) counter.add(lines, sizeOfLines);
    }
  }
  return counter.bytes;
}
