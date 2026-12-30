import { ChangeSet, Text } from '@codemirror/state';

/** In how many places the text may differ by what is done here, to follow each change through them. */
const MAX_PLACES = 1000;

function placesIn(changes: ChangeSet): number {
  let places = 0;
  changes.iterChangedRanges(() => places++, true);
  return places;
}

/** The smallest replacement that makes one text of another. */
function replacementFor(before: Text, after: Text): ChangeSet {
  const [one, other] = [before.toString(), after.toString()];
  const shorter = Math.min(one.length, other.length);
  let start = 0;
  while (start < shorter && one[start] === other[start]) start++;
  let end = 0;
  while (end < shorter - start && one.at(-1 - end) === other.at(-1 - end)) end++;
  return ChangeSet.of({ from: start, to: one.length - end, insert: after.slice(start, other.length - end) }, one.length);
}

/** What was changed since some moment, with what others did kept apart from what was done here. */
export class ChangesSince {
  /** Whether others changed something. */
  hasOthers = false;
  /** Whether too much was changed here to say who did what. Only that something was is known then. */
  isUnclear = false;
  /** Leads from the text without the changes made here to the one there is now; null while they are the same. */
  private own: ChangeSet | null = null;

  /** @param without - The text at that moment. It takes the changes of others alone. */
  constructor(private without: Text) {}

  /** Whether something was changed here. */
  get hasOwn(): boolean {
    return this.isUnclear || this.own !== null;
  }

  /** The text as it would be had nothing been changed here; empty where that is unclear. */
  get textOfOthers(): Text {
    return this.without;
  }

  /**
   * Takes a change.
   *
   * @param changes - What is changed.
   * @param after - The text that comes of it.
   * @param isOwn - Whether it is made here.
   */
  add(changes: ChangeSet, after: Text, isOwn: boolean): void {
    this.hasOthers ||= !isOwn;
    if (this.isUnclear) return;
    if (isOwn) this.own = this.own?.compose(changes) ?? changes;
    else if (this.own === null) this.without = after;
    else this.own = this.belowOthers(this.own, changes, after);
    if (this.own === null || placesIn(this.own) <= MAX_PLACES) return;
    this.isUnclear = true;
    this.own = null;
    this.without = Text.empty;
  }

  /** Gives what was done here a change of others to stand on, and tells what it is then. */
  private belowOthers(before: ChangeSet, changes: ChangeSet, after: Text): ChangeSet {
    const alone = changes.map(before.invertedDesc);
    this.without = alone.apply(this.without);
    const own = before.map(alone);
    // What others did within something that was typed here goes with it.
    const text = own.apply(this.without);
    return text.eq(after) ? own : own.compose(replacementFor(text, after));
  }

  /**
   * Finds a place of the text as it is now in the one without the changes made here.
   *
   * @param position - Where it is now.
   * @returns Where it is there.
   */
  placeWithoutOwn(position: number): number {
    return this.own?.invertedDesc.mapPos(position, 1) ?? position;
  }
}
