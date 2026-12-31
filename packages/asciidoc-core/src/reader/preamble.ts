/**
 * Knows whether the page has a part before its first section, which the render gives an id of its own (`Parser.nextSection`).
 */
export class Preamble {
  private isPossible: boolean;
  private hasStarted = false;

  /**
   * Starts at the body of a document.
   *
   * @param isBook - Whether it is a book, where such a part needs no section below it.
   * @param hasTitle - Whether the document has a title.
   */
  constructor(private readonly isBook: boolean, private readonly hasTitle: boolean) {
    this.isPossible = isBook || hasTitle;
  }

  /** The same once more, to go back to. */
  copy(): Preamble {
    const copy = new Preamble(this.isBook, this.hasTitle);
    copy.isPossible = this.isPossible;
    copy.hasStarted = this.hasStarted;
    return copy;
  }

  /** Whether both go on in the same way. */
  isSameAs(other: Preamble): boolean {
    return this.isBook === other.isBook && this.hasTitle === other.hasTitle && this.isPossible === other.isPossible && this.hasStarted === other.hasStarted;
  }

  /** Notes that a block outside of all others is about to be read. */
  startBlock(style: string | null): void {
    // Without a title above it an abstract at the start of a book stands for itself.
    if (!this.hasTitle && !this.hasStarted && style === 'abstract') this.isPossible = false;
  }

  /** Notes that such a block has been read. */
  endBlock(): void {
    this.hasStarted = this.isPossible;
  }

  /**
   * Notes the title of a section.
   *
   * @returns Whether what stands above it is such a part.
   */
  startSection(): boolean {
    const isAbove = this.hasStarted;
    this.isPossible = false;
    this.hasStarted = false;
    return isAbove;
  }

  /**
   * Ends the document.
   *
   * @returns Whether all of it is such a part.
   */
  end(): boolean {
    return this.hasStarted && this.isBook;
  }
}
