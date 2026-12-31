import { MatchedFences, type Culprit } from './matched-fences';
import { isAmong, openIn, OtherReadings } from './other-readings';
import type { Reading, ReadOptions } from './read-options';
import { readEveryRegion, readsLine, unsureLines } from './read-structure';
import { isSamePlace, type FencedBlock, type Place } from './structure';

/** Whether one of the fences of a reading closes a block that another one leaves open, or is closed itself. */
const closesOneOf = ({ blocks }: Reading, open: readonly FencedBlock[]): boolean =>
  blocks.some(({ opening, closing }) => closing !== null && open.some((block) => isSamePlace(opening, block.opening) || isSamePlace(closing, block.opening)));

/** Looks for the fences of a file that open a block which nothing closes, in reading after reading. */
class UnclosedSearch {
  private readonly render: Reading;
  private readonly inRender: MatchedFences;
  /** The lines of the file that the render may read in another way than it seems. */
  private readonly unsure: ReadonlySet<number>;
  /** The blocks that are open whatever the regions hold. */
  private readonly certain: readonly FencedBlock[];
  /** Where the blocks start that were found, by line. */
  private readonly found = new Map<number, Place>();

  constructor(
    private readonly file: string,
    private readonly readings: readonly Reading[],
    private readonly others: OtherReadings,
  ) {
    [this.render] = readings;
    this.inRender = new MatchedFences(this.render);
    this.unsure = new Set(unsureLines(this.render, file));
    this.certain = openIn(this.render).filter(({ opening }) => opening.file !== file || !this.unsure.has(opening.line));
  }

  /** All of them, in the order they stand there. */
  run(): readonly Place[] {
    for (const block of this.certain) this.addCertain(block);
    for (const [index, reading] of this.readings.entries()) this.addThoseOf(reading, this.readings.slice(0, index));
    return [...this.found.values()].toSorted((one, other) => one.from - other.from);
  }

  private addCertain(block: FencedBlock): void {
    const place = this.causeOf(block);
    if (place?.file !== this.file || this.unsure.has(place.line)) return;
    if (!this.others.isLeftOver(place, this.render)) this.found.set(place.line, place);
  }

  /** The fence because of which the render leaves a block open, which can stand above the include that has the block. */
  private causeOf(block: FencedBlock): Place | undefined {
    if (block.opening.file === this.file) return block.opening;
    return this.inRender.causeAbove(block, (name) => this.others.fencesAlone(name))?.place;
  }

  /** Adds what a reading leaves open that is not open in every case. */
  private addThoseOf(reading: Reading, earlier: readonly Reading[]): void {
    // A region with a fence that closes what the render leaves open has none too many.
    if (closesOneOf(reading, openIn(this.render))) return;
    const open = openIn(reading).filter((block) => !isAmong(block, this.certain));
    if (open.length === 0) return;
    const culpritsOf = this.culpritsIn(reading);
    for (const block of open) {
      const culprits = culpritsOf(block);
      if (!this.isWorthLooking(culprits, reading)) continue;
      const culprit = culprits.find((one) => this.isLeftOver(one, block, reading, earlier));
      if (culprit !== undefined) this.found.set(culprit.place.line, culprit.place);
    }
  }

  /** Gives the fences that can be the ones too many where a reading leaves a block open, the likeliest first. */
  private culpritsIn(reading: Reading): (block: FencedBlock) => readonly Culprit[] {
    if (reading === this.render) return ({ opening, terminator }) => [{ place: opening, terminator }];
    const fences = new MatchedFences(reading);
    const openAlone = this.others.openAlone(reading, this.file);
    const isOpenAlone = (fence: Place): boolean => fence.file === this.file && openAlone.has(fence.from);
    return (block) => fences.culpritsOf(block, this.inRender, isOpenAlone);
  }

  private isWorthLooking([first]: readonly Culprit[], reading: Reading): boolean {
    if (first === undefined || first.place.file !== this.file || this.found.has(first.place.line)) return false;
    return !this.others.isLeftOver(first.place, reading);
  }

  /** Whether a fence is one too many in this file, and no other region can close the block. */
  private isLeftOver(culprit: Culprit, block: FencedBlock, reading: Reading, earlier: readonly Reading[]): boolean {
    const { file, line } = culprit.place;
    if (file !== this.file || this.found.has(line)) return false;
    // The first reading that has a line has the fewest conditions turned round for it.
    if (earlier.some((one) => readsLine(one, file, line))) return false;
    return this.others.leaveOpen(culprit, block, reading, this.certain);
  }
}

/**
 * Finds the blocks of a file that are never closed: those of the render, and those of the regions it leaves out. Where a
 * condition decides, be it that an include above it is not known, a block is one only if no other region
 * with such a fence can close it: its two fences can stand below conditions that say the same in other words. A fence of
 * this file that an unclosed block of an included one leaves over is none, as the block is found there.
 *
 * @param content - The text of the file.
 * @param options - What it is read with.
 * @returns The places of the fences that open them, in order.
 */
export function unclosedBlocks(content: string, options: ReadOptions): readonly Place[] {
  const { file, known, resolveInclude = () => 'unavailable' as const } = options;
  // Readings that are there already look for no include again.
  const included = new Map<string, string>();
  const watched: ReadOptions = {
    ...options,
    resolveInclude: (target, from, open) => {
      const answer = resolveInclude(target, from, open);
      if (typeof answer === 'object') included.set(answer.file, answer.content);
      return answer;
    },
  };
  const { readings } = readEveryRegion(content, watched);
  const texts = known?.isOf(content, options) === true ? known.texts : included;
  return new UnclosedSearch(file, readings, new OtherReadings(watched, content, texts, readings)).run();
}
