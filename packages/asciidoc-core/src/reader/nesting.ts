/** How deep blocks, list items and cells may stand in each other. What stands deeper is not read. */
const MAX_NESTING = 200;

/** Counts how many blocks, list items and cells stand around the lines that are read right now. */
export class Nesting {
  private level: number;

  /**
   * Starts where a document stands.
   *
   * @param outside - How many stand around the document itself, where that is a cell of a table.
   */
  constructor(private readonly outside: number) {
    this.level = outside;
  }

  /** How many there are, for a document that stands in the innermost of them. */
  get depth(): number {
    return this.level;
  }

  /** Whether none of them belongs to the document. */
  get isOutermost(): boolean {
    return this.level === this.outside;
  }

  /**
   * Goes into one more.
   *
   * @returns False for one that stands too deep to be read, which there is nothing to {@link leave} of.
   */
  enter(): boolean {
    if (this.level >= MAX_NESTING) return false;
    this.level++;
    return true;
  }

  /** Comes out of the innermost one. */
  leave(): void {
    this.level--;
  }
}
