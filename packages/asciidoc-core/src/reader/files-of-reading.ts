import type { TextRange } from '../types';
import { listsByKey } from './sorted';
import type { DocumentStructure, IncludeEvent, LineKind } from './structure';

/** An include that brings nothing. */
export interface MissingInclude {
  /** The file with the directive. */
  readonly file: string;
  /** What the directive names, with its attributes replaced. */
  readonly target: string;
  /** Where the directive stands. */
  readonly range: TextRange;
  /** Whether it stands in a block that shows its text as it is written, where the author may mean the directive itself. */
  readonly isExample: boolean;
}

/** The files a document is made of. */
export interface FilesOfReading {
  /** The document and all that it includes, in the order they come up first. Those whose text is not known are among them. */
  readonly files: readonly string[];
  /** Those it only shows as they are written, between two fences of a file around them. */
  readonly examples: ReadonlySet<string>;
  /** The includes that bring nothing, each once for a target. */
  readonly missing: readonly MissingInclude[];
}

/** Kinds of lines a file has where it is only shown as it is written. */
const AS_WRITTEN: ReadonlySet<LineKind> = new Set(['verbatim', 'passthrough', 'blank', 'directive', 'include', 'skipped', 'unread']);

/** What closes a block that shows its text as it is written. */
const LISTING = /^(?:-{4,}|\.{4,}|\+{4,}|`{3,})$/;

/** The lines of files that stand between two fences of the same file, or behind one that is never closed. */
class LinesInBlocks {
  private readonly depths = new Map<string, Int32Array>();
  private readonly blocks: ReadonlyMap<string, DocumentStructure['blocks']>;

  constructor(blocks: DocumentStructure['blocks']) {
    this.blocks = listsByKey(blocks.map((block) => [block.opening.file, block] as const));
  }

  has({ file, line }: { readonly file: string; readonly line: number }): boolean {
    const depths = this.depths.get(file) ?? this.depthsIn(file);
    this.depths.set(file, depths);
    return depths[Math.min(line, depths.length - 1)] > 0;
  }

  /** In how many blocks each line of a file stands, and at the end each line below. */
  private depthsIn(file: string): Int32Array {
    const blocks = (this.blocks.get(file) ?? []).filter(({ closing }) => closing === null || closing.file === file);
    let last = 0;
    for (const { opening, closing } of blocks) last = Math.max(last, closing?.line ?? opening.line + 1);
    const depths = new Int32Array(last + 1);
    for (const { opening, closing } of blocks) {
      depths[opening.line + 1]++;
      if (closing !== null) depths[closing.line]--;
    }
    for (let line = 1; line < depths.length; line++) depths[line] += depths[line - 1];
    return depths;
  }
}

/**
 * Finds the files a document is made of.
 *
 * @param reading - That of the document.
 * @param root - The name of the document.
 * @param fileOf - Finds the file of an include whose text is not known yet: null where the project has none.
 * @returns The files, and the includes that bring none.
 */
export function filesOf(reading: DocumentStructure, root: string, fileOf: (include: IncludeEvent) => string | null = () => null): FilesOfReading {
  const includes: Array<readonly [string, IncludeEvent]> = [];
  const missing = new Map<string, IncludeEvent>();
  for (const event of reading.events) {
    if (event.type !== 'include') continue;
    if (event.outcome === 'missing') missing.set(`${event.place.from} ${event.place.file} ${event.target}`, event);
    const file = event.outcome === 'unavailable' ? fileOf(event) : event.file;
    if (file !== null) includes.push([file, event]);
  }
  // A verse has text in it, and no example.
  const inBlocks = new LinesInBlocks(reading.blocks.filter(({ terminator, closing }) => closing !== null && !terminator.startsWith('_')));
  const examples = new Set<string>();
  for (const [file, places] of listsByKey(includes)) {
    // An example shows what it includes as it is written, too.
    if (
      file !== root &&
      (reading.lines.get(file) ?? []).every((kind) => AS_WRITTEN.has(kind)) &&
      places.every(({ place }) => examples.has(place.file) || inBlocks.has(place))
    ) {
      examples.add(file);
    }
  }
  const inListings = new LinesInBlocks(missing.size === 0 ? [] : reading.blocks.filter(({ terminator }) => LISTING.test(terminator)));
  return {
    files: [...new Set([root, ...includes.map(([file]) => file)])],
    examples,
    missing: [...missing.values()].map(({ target, place }) => ({
      file: place.file,
      target,
      range: { from: place.from, to: place.to },
      isExample: examples.has(place.file) || inListings.has(place),
    })),
  };
}
