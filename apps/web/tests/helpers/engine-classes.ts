/** Stand-ins of the classes of Asciidoctor whose methods the preview puts its limits around. */

/** A node of a document. */
export class AbstractNode {
  /** The texts of its passthroughs, each of which comes back in place of its number. */
  readonly passthroughs: string[] = [];

  /**
   * Stands in a document.
   *
   * @param document - Its document, if it has one.
   * @param reftext - What a cross reference shows for it.
   */
  constructor(readonly document?: unknown, readonly reftext: string | null = null) {}

  /**
   * Puts one passthrough back, and those within it.
   *
   * @param text - The mark of it.
   * @returns Its text.
   */
  async restorePassthroughs(text: string): Promise<string> {
    const held = this.passthroughs[Number(/\d+/.exec(text)?.[0])];
    if (held === 'fails') throw new Error('Not converted.');
    return held.includes('\u{96}') ? this.restorePassthroughs(held) : held;
  }
}

/** A node that a cross reference can name. */
export class AbstractBlock extends AbstractNode {
  /**
   * Gives the text for a cross reference.
   *
   * @returns The text, or null where it has none.
   */
  async xreftext(): Promise<string | null> {
    return this.reftext;
  }
}

/** A section. Like Asciidoctor's, it has a method of its own. */
export class Section extends AbstractBlock {
  /** @inheritdoc */
  override async xreftext(): Promise<string | null> {
    return this.reftext;
  }
}

/** A node in a text, whose method does not wait. */
export class Inline extends AbstractNode {
  /**
   * Gives the text for a cross reference.
   *
   * @returns The text, or null where it has none.
   */
  xreftext(): string | null {
    return this.reftext;
  }
}

/** A document, which reads nothing. */
export class Document extends AbstractNode {
  /** The values of its counters. */
  _counters: Record<string, string | number> | null = {};

  /**
   * Starts with some attributes.
   *
   * @param attributes - Their values.
   * @param parentDocument - The document around it, for the cell of a table.
   * @param options - What it is loaded with.
   */
  constructor(
    public attributes: Record<string, unknown>,
    readonly parentDocument: Document | null = null,
    readonly options: Readonly<Record<string, unknown>> = {},
  ) {
    super();
  }

  /**
   * Finds the value of an attribute.
   *
   * @param name - Its name.
   * @returns The value, if it has one.
   */
  getAttribute(name: string): unknown {
    return this.attributes[name];
  }

  /**
   * Reads the document.
   *
   * @returns The document itself.
   */
  async parse(): Promise<this> {
    return this;
  }
}
