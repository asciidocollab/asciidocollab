/** Something that is kept as long as there is room for it. */
interface KeptThing {
  readonly bytes: number;
  readonly drop: () => void;
}

/** Bounds how much memory many things take together, whatever they are: what was used longest ago goes first. */
export class KeptWithin {
  /** The one that was used last is the last one. */
  private readonly things = new Map<string, KeptThing>();
  private all = 0;

  /** @param budget - How many bytes they may take. */
  constructor(private readonly budget: number) {}

  /** How many bytes all that is kept takes. */
  get bytes(): number {
    return this.all;
  }

  /**
   * Counts a thing in, in the place of the one of the same name, and drops others until there is room.
   *
   * @param name - Says which thing it is.
   * @param bytes - What it takes.
   * @param drop - Lets go of it.
   */
  put(name: string, bytes: number, drop: () => void): void {
    this.forget(name);
    // What finds no room at all takes nothing away from the others.
    if (bytes > this.budget) return drop();
    this.things.set(name, { bytes, drop });
    this.all += bytes;
    for (const [oldest, thing] of this.things) {
      if (this.all <= this.budget) return;
      this.forget(oldest);
      thing.drop();
    }
  }

  /**
   * Notes that a thing is used, if it is still there.
   *
   * @param name - Says which one.
   */
  use(name: string): void {
    const thing = this.things.get(name);
    if (thing === undefined) return;
    this.things.delete(name);
    this.things.set(name, thing);
  }

  private forget(name: string): void {
    this.all -= this.things.get(name)?.bytes ?? 0;
    this.things.delete(name);
  }
}
