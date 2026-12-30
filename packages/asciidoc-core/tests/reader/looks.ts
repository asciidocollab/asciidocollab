import type { DocumentPart } from '../../src/reader';

/** Counts how often somebody looks at what was found in a document. */
export class Looks {
  /** How often so far. */
  count = 0;

  /** Hands out a part whose events, texts and conditions count each look at them. It is what a reading keeps. */
  readonly keep = (part: DocumentPart): DocumentPart => ({
    ...part, events: this.counted(part.events), markup: this.counted(part.markup), places: this.counted(part.places),
    skippedRegions: this.counted(part.skippedRegions), readRegions: this.counted(part.readRegions),
  });

  private counted<Item extends object>(items: readonly Item[]): Item[] {
    return items.map((item) => new Proxy(item, {
      get: (target, name): unknown => {
        this.count++;
        return Reflect.get(target, name);
      },
    }));
  }
}
