import type { Piece } from './piece-run';
import type { OpenRegion } from './preprocessor';
import type { SourceLine } from './source-line';
import type { Place } from './structure';

/** A line of nothing but text, or a blank one: no item, term, title, fence, macro, entry or directive. */
const PLAIN = /^(?:[\p{L}\p{N}](?!\S{0,5}[.)] )(?:(?!::|;;|\{(?:set|counter)).)*)?$/u;

/** What can stand above a condition so that no block goes on in it. */
const BETWEEN_BLOCKS = /^(?:endif::.*)?$/;

/** A condition with nothing else on its line. */
const ALONE = /\[\s*\]$/;

const NAME_OR_VALUE = /\{(?:[^{}:]*:!?)?([\w-]+)/g;

interface Region {
  readonly place: Place;
  readonly end: Place | null;
}

/** Whether a region holds only text, with blank lines around it, so that the lines below are read in one way with it and without it. */
function isPlain({ place, end }: Region, lines: readonly SourceLine[]): boolean {
  const textAt = (number: number): string => lines.at(number)?.text ?? '';
  if (end?.file !== place.file || !ALONE.test(textAt(place.line - 1)) || textAt(end.line) !== '') return false;
  return (place.line === 1 || BETWEEN_BLOCKS.test(textAt(place.line - 2))) && lines.slice(place.line, end.line - 1).every(({ text }) => PLAIN.test(text));
}

/**
 * Whether a document only shows another text where some attributes are others, and still has the same files and sets the
 * same attributes.
 *
 * @param pieces - What the document was read in.
 * @param linesOf - Finds the lines of a file in it.
 * @param isMeant - Says for the name of an attribute whether it can be another one.
 * @param known - The pieces for which this is so. Nobody looks at them.
 * @returns False as well where that takes a closer look.
 */
export function hasOnlyOtherText(
  pieces: readonly Piece[],
  linesOf: (file: string) => readonly SourceLine[],
  isMeant: (name: string) => boolean,
  known: ReadonlySet<Piece>,
): boolean {
  const asksIn = (text: string): boolean => [...text.matchAll(NAME_OR_VALUE)].some(([, name]) => isMeant(name));
  // A region over several pieces is more than a text or two, and stands in the last of them.
  const isMeantBy = ({ noted }: OpenRegion): boolean =>
    noted !== null && 'opposite' in noted && [...noted.opposite.keys()].some((name) => isMeant(name));
  const startsWithin = (piece: Piece | undefined): boolean =>
    piece?.start?.regions.some((region) => isMeantBy(region)) === true;
  return pieces.every((piece, index) => {
    if (known.has(piece)) return true;
    const {
      looked,
      found: { places, skippedRegions, forgotten, readRegions },
    } = piece;
    if (startsWithin(piece) || startsWithin(pieces.at(index + 1))) return false;
    if (![...looked].some((name) => isMeant(name))) return true;
    if (
      places.some(({ file, from, kinds }) =>
        linesOf(file)
          .slice(from, from + kinds.length)
          .some(({ text }) => asksIn(text)),
      )
    ) {
      return false;
    }
    const regions = [
      ...skippedRegions,
      ...forgotten,
      ...readRegions.map(({ opposite, ...region }) => ({ ...region, ways: [opposite] })),
    ];
    return regions.every(
      (region) =>
        !region.ways.some((way) => [...way.keys()].some((name) => isMeant(name))) ||
        isPlain(region, linesOf(region.place.file)),
    );
  });
}
