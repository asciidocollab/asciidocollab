import { ownPlaceOf, type Place } from './place';
import type { SourceLine } from './source-line';
import type { MarkupText } from './structure';

/**
 * A place that uses or sets an attribute, in a text or in a line that is none. It holds places and values alone: what is
 * kept of a document would otherwise keep every line it was read from.
 */
export interface AttributeUse {
  /**
   * `reference` for `{name}`, `set` for `{set:name:value}`, `counter` for `{counter:name}` and `{counter2:name}`, and
   * `condition` for a name an `ifdef`, `ifndef` or `endif` asks for.
   */
  readonly kind: 'reference' | 'set' | 'counter' | 'condition';
  /** The name as it is written, without a `!`. */
  readonly name: string;
  /** All of it, from brace to brace, or the whole directive. */
  readonly place: Place;
  /** The name alone. */
  readonly namePlace: Place;
  /**
   * What stands there on the page, or what a `set` gives the attribute; null where there is no value. Missing for a
   * condition, and where the values of the document have grown too long to keep them.
   */
  readonly value?: string | null;
  /** Set where the page has no value and the PDF has one. */
  readonly isSetInPdf?: true;
  /** Set where the render never comes to it: in a passthrough on a line it drops. */
  readonly isLeftOut?: true;
}

/** Such a place in a line, by the indexes of its characters. */
export interface WrittenUse {
  /** What of it is written so. */
  readonly kind: Exclude<AttributeUse['kind'], 'condition'>;
  /** As it is written, without a `!`. */
  readonly name: string;
  /** The index of the brace that opens it. */
  readonly from: number;
  /** The index behind the brace that closes it. */
  readonly to: number;
  /** Where the name starts. */
  readonly nameFrom: number;
  /** What stands there, or undefined where there is no value. */
  readonly value: string | undefined;
  /** Set for one in a passthrough that goes with a dropped line. */
  readonly isLeftOut?: true;
}

/**
 * Takes a use where the text is replaced, the one moment at which its value is known.
 *
 * @param use - What was found.
 * @param line - Where.
 */
export type NoteUse = (use: WrittenUse, line: SourceLine) => void;

/** Takes what a text uses while it is replaced. */
export interface UseTaker {
  /** Takes one use after the other. */
  readonly note: NoteUse;
  /**
   * Called where the render comes to the images of the text: its references are replaced, those in passthroughs are not.
   *
   * @param seen - What the text sees by then.
   */
  readonly atImages?: (seen: Values) => void;
}

/** The folders the images of a text are looked for in. */
export interface ImageFolders {
  /** On the page. */
  readonly html: string;
  /** In the PDF. */
  readonly pdf: string;
}

type Values = Pick<ReadonlyMap<string, string>, 'get'>;

/** The attribute with the folder of the images. */
export const IMAGE_FOLDER = 'imagesdir';

/** What a text uses, as far as there is any of it. */
export type UsesOfText = Pick<MarkupText, 'uses' | 'folders' | 'foldersInPassed'>;

/** What the PDF has of the attributes, which is not always what the page has. */
export interface ValuesInPdf {
  /**
   * Finds the value the PDF has.
   *
   * @param name - The attribute, in small letters.
   * @returns Undefined where it is not set.
   */
  readonly getInPdf: (name: string) => string | undefined;
}

/**
 * Whether an image may stand in a line.
 *
 * @param line - One of a text or of a value.
 */
export const mayHoldImage = ({ text }: Pick<SourceLine, 'text'>): boolean => text.includes('image:');

/** Collects the uses in one text. */
export class NotedUses implements UseTaker {
  /** Those so far, in the order Asciidoctor comes to them. */
  private readonly all: AttributeUse[] = [];
  /** The names the text itself has set or counted, which are the same in both renders. */
  private readonly changed = new Set<string>();
  private folders: ImageFolders | null = null;

  /**
   * Starts without any.
   *
   * @param keepsValues - False once the values of a document have grown too long.
   * @param inPdf - What the text sees in the PDF, where that is not what it sees on the page.
   */
  constructor(private readonly keepsValues: boolean, private readonly inPdf: ValuesInPdf | null = null) {}

  /**
   * Takes one more. What the reader has made of a line is left out: the uses in that are noted by themselves, and here
   * nobody can say where they stand.
   */
  readonly note: NoteUse = ({ kind, name, from, to, nameFrom, value, isLeftOut }, line) => {
    const key = name.toLowerCase();
    if (kind !== 'reference') this.changed.add(key);
    const place = ownPlaceOf(line, from, to);
    const namePlace = ownPlaceOf(line, nameFrom, nameFrom + name.length);
    if (place === null || namePlace === null) return;
    const isSetInPdf = kind === 'reference' && value === undefined && !this.changed.has(key) && this.inPdf?.getInPdf(key) !== undefined;
    this.all.push({
      kind,
      name,
      place,
      namePlace,
      ...(this.keepsValues && { value: value ?? null }),
      ...(isSetInPdf && { isSetInPdf }),
      ...(isLeftOut && { isLeftOut }),
    });
  };

  /** @inheritdoc */
  readonly atImages = (seen: Values): void => {
    this.folders = this.foldersAfter(seen);
  };

  /**
   * Says what the text uses.
   *
   * @param lines - The text.
   * @param after - What the page has behind it.
   */
  in(lines: readonly SourceLine[], after: Values): UsesOfText {
    const uses = this.all.length > 0 && { uses: this.all };
    if (!lines.some((line) => mayHoldImage(line))) return { ...uses };
    const foldersInPassed = this.foldersAfter(after);
    const { folders } = this;
    return folders === null || (folders.html === foldersInPassed.html && folders.pdf === foldersInPassed.pdf)
      ? { ...uses, folders: foldersInPassed }
      : { ...uses, folders, foldersInPassed };
  }

  private foldersAfter(after: Values): ImageFolders {
    const html = after.get(IMAGE_FOLDER) ?? '';
    return { html, pdf: this.inPdf === null || this.changed.has(IMAGE_FOLDER) ? html : this.inPdf.getInPdf(IMAGE_FOLDER) ?? '' };
  }
}
