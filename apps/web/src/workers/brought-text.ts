import { AbstractBlock, Document, Inline, Section } from 'asciidoctor';
import { wrapEngineMethod } from './engine-method';
import { MAX_BROUGHT_TEXT } from './render-protocol';

/** How many characters make a text long. Shorter ones always come in, as settings such as the folder of the pictures do. */
export const LONG = 100;

/**
 * Counts the text that one document shows although it stands elsewhere in it: the values of attributes, the titles that
 * cross references show, and the passthroughs that come back.
 */
export class BroughtText {
  /** Whether there was no room for some text. */
  isLeftOut = false;
  private length = 0;
  private isPaused = false;

  /**
   * Starts with nothing counted.
   *
   * @param room - How many characters the document may bring in.
   */
  constructor(private readonly room = MAX_BROUGHT_TEXT) {}

  /**
   * Counts one more text, if there is room for it.
   *
   * @param length - How many characters it has.
   * @returns False when it has to be left out.
   */
  take(length: number): boolean {
    if (this.isPaused) return true;
    const hasRoom = this.length + length <= this.room;
    if (hasRoom) this.length += length;
    else this.isLeftOut = true;
    return hasRoom;
  }

  /**
   * Counts nothing, and leaves nothing out, while something is read that the page does not show there.
   *
   * @param read - Reads it.
   * @returns What was read.
   */
  pause<Value>(read: () => Value): Value {
    this.isPaused = true;
    try {
      return read();
    } finally {
      this.isPaused = false;
    }
  }
}

/** What each document brings in. The cells of a table that are documents of their own count with the one around them. */
const COUNTS = new WeakMap<object, BroughtText>();

const propertyOf = (holder: object, name: string): unknown => Reflect.get(holder, name);

/** The room that a document is loaded with. */
function roomOf(document: object): number | undefined {
  const { max_brought_text: room }: { readonly max_brought_text?: unknown } = Reflect.get(document, 'options');
  return typeof room === 'number' ? room : undefined;
}

/** The count of a document that Asciidoctor is about to read. */
function countFor(document: object): BroughtText {
  const around = propertyOf(document, 'parentDocument');
  const count = (around instanceof Object && COUNTS.get(around)) || new BroughtText(roomOf(document));
  COUNTS.set(document, count);
  return count;
}

/** The count of a document, or a new one where it is not read. */
const broughtTextOf = (document: unknown): BroughtText => (document instanceof Object && COUNTS.get(document)) || new BroughtText();

/**
 * Finds the count of the document a node stands in.
 *
 * @param node - A node of Asciidoctor.
 * @returns The one count of the whole document. It is a new one where no document is read.
 */
export function broughtTextAt(node: object): BroughtText {
  return broughtTextOf(propertyOf(node, 'document'));
}

/**
 * The values of a document as Asciidoctor reads them, wherever it shows one. Each long value counts every time, and one
 * without room gives its name in braces, as a reference to it is written.
 */
function counted(values: object, count: BroughtText): object {
  // Who asks for all names and then for each value in turn makes a copy, as for the cell of a table, and shows none of them.
  let toCopy: Iterator<string | symbol> | null = null;
  const isCopied = (name: string | symbol): boolean => {
    if (toCopy?.next().value === name) return true;
    toCopy = null;
    return false;
  };
  return new Proxy(values, {
    ownKeys(target) {
      const names = Reflect.ownKeys(target);
      toCopy = names.values();
      return names;
    },
    get(target, name) {
      const value: unknown = Reflect.get(target, name);
      if (isCopied(name) || typeof value !== 'string' || value.length <= LONG || count.take(value.length)) return value;
      return `{${String(name)}}`;
    },
  });
}

/**
 * Gives every document one limit to the text it brings in from elsewhere in it, which the option `max_brought_text` can
 * change. What has no room behind the limit stays as it is written, and the page says so.
 *
 * Has to run once, before the first document is loaded.
 *
 * @throws {TypeError} When Asciidoctor reads documents or names targets in another way than the one this changes.
 */
export function limitBroughtText(): void {
  wrapEngineMethod(Document, 'parse', (parse) => function parseCounted(...parameters) {
    if (!COUNTS.has(this)) {
      const count = countFor(this);
      for (const name of ['attributes', '_counters']) {
        const values = propertyOf(this, name);
        if (values instanceof Object) Reflect.set(this, name, counted(values, count));
      }
    }
    return Reflect.apply(parse, this, parameters);
  });
  for (const target of [AbstractBlock, Section, Inline]) {
    wrapEngineMethod(target, 'xreftext', (xreftext) => async function countedXreftext(...parameters) {
      const text = await Reflect.apply(xreftext, this, parameters);
      const isShown = typeof text !== 'string' || text.length <= LONG || broughtTextAt(this).take(text.length);
      // Without a text, a cross reference shows the id it names.
      return isShown ? text : null;
    });
  }
}

/**
 * Reads something of a document for the app itself, which puts it into no text of the page.
 *
 * @param document - One that is loaded.
 * @param read - Reads it.
 * @returns What was read, whole, whether the document has room for it or not.
 */
export function readWhole<Value>(document: object, read: () => Value): Value {
  return broughtTextOf(document).pause(read);
}

/**
 * Reads the value of an attribute in the same way.
 *
 * @param document - One that is loaded.
 * @param name - Which one.
 * @returns The whole value, whether the document has room for it or not.
 */
export function attributeOf(document: Pick<Document, 'getAttribute'>, name: string): unknown {
  return readWhole(document, () => document.getAttribute(name));
}

/**
 * Whether a document has text that it does not show, as there was no room for it.
 *
 * @param document - One that is converted.
 * @returns False where all is shown.
 */
export const leavesTextOut = (document: object): boolean => COUNTS.get(document)?.isLeftOut === true;
