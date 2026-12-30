import { Extensions, type Document } from 'asciidoctor';
import type { AttributeChange, RenderPlace } from './render-protocol';

type Changes = Readonly<Record<string, AttributeChange>>;

const valueIn = (document: Document, name: string): string | null => {
  const value: unknown = document.getAttribute(name);
  return typeof value === 'string' ? value : null;
};

function put(document: Document, name: string, value: string | null): void {
  if (value === null) document.removeAttribute(name);
  else document.setAttribute(name, value);
}

/** Gives the text of an included file the attributes that text finds there, which conditions and includes do not. */
export class TextAttributes {
  /** What `load` takes for it. */
  readonly options: { readonly extension_registry?: ReturnType<typeof Extensions.create> };
  private readonly inText: Changes;
  /** What the header of the file has left of the attributes the early text finds changed. */
  private readonly found = new Map<string, string | null>();

  /**
   * Prepares it for one file.
   *
   * @param place - Where the file is included. Nothing changes without one.
   */
  constructor({ inText = {}, inTextReadEarly = {} }: Partial<RenderPlace> = {}) {
    this.inText = inText;
    const early = Object.entries(inTextReadEarly);
    if (early.length === 0) {
      this.options = {};
      return;
    }
    const { found } = this;
    const extensions = Extensions.create();
    // It runs before Asciidoctor replaces the references in lists and cells.
    extensions.treeProcessor(function () {
      this.process((document: Document) => {
        for (const [name, { before, after }] of early) {
          const own = valueIn(document, name);
          found.set(name, own);
          // What the file has set itself counts there as well.
          if (own === before) put(document, name, after);
        }
        return document;
      });
    });
    this.options = { extension_registry: extensions };
  }

  /**
   * Gives the rest of the text its attributes. It is for the time between `load` and `convert`.
   *
   * @param document - The loaded file.
   */
  applyTo(document: Document): void {
    for (const [name, value] of this.found) put(document, name, value);
    for (const [name, { before, after }] of Object.entries(this.inText)) if (valueIn(document, name) === before) put(document, name, after);
  }
}
