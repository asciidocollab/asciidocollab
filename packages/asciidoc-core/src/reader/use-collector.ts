import type { TextRange } from '../types';
import type { PlacesLeft } from './asked-places';

/** A place that defines or uses an attribute, shows an image or includes a file. */
export interface FoundUse {
  /** `definition` for an entry, a `{set:}` and a counter, `condition` for a name an `ifdef`, `ifndef` or `endif` asks for. */
  readonly kind: 'definition' | 'reference' | 'condition' | 'image' | 'include';
  /** The attribute, or the target of an image or include, as it is written. */
  readonly name: string;
  /** The file it stands in. */
  readonly file: string;
  /** The number of its line, or of the first one. */
  readonly line: number;
  /** All of it: `{name}`, the entry with its value, the directive, the macro up to the end of its line. */
  readonly whole: TextRange;
  /** The name or target alone. */
  readonly place: TextRange;
  /**
   * Of a reference what stands there, and of a definition what it gives the attribute; null for a reference without a
   * value and a definition that unsets it. Missing for all else, where no reading shows the line, and where the values of
   * the document have grown too long to keep them.
   */
  readonly value?: string | null;
  /** Set where the page has no value and the PDF has one. */
  readonly isSetInPdf?: true;
  /** Set for an entry below the header of the document. */
  readonly isInBody?: true;
  /** False where the render drops the block it stands in, but true in a line that is only dropped for an attribute without a value. */
  readonly isShown: boolean;
  /** False where only a reading with other attributes has it, or none. */
  readonly isInDocument: boolean;
  /** Of an image, the folders it is looked for in, in each reading that shows it. */
  readonly folders?: { readonly html: ReadonlySet<string>; readonly pdf: ReadonlySet<string> };
  /** Of an image with an attribute in its name, the name with the values it has, in each reading that shows it. */
  readonly targets?: ReadonlySet<string>;
  /** Set for an image that may be looked for in yet another folder, as the render reads files above it that were too much here. */
  readonly isUnsure?: true;
}

/** The uses of a document by the file they stand in. */
export type UsesByFile = ReadonlyMap<string, readonly FoundUse[]>;

/** The folders each render looks for an image in. */
export type Folders = NonNullable<FoundUse['folders']>;

/** What a use can be. */
export type KindOfUse = FoundUse['kind'];

const KINDS_OF_USE: readonly KindOfUse[] = ['definition', 'reference', 'condition', 'image', 'include'];

/** All of them. */
export const ALL_KINDS: ReadonlySet<KindOfUse> = new Set(KINDS_OF_USE);

/** Names a use among all of a file. A number takes no memory of its own. */
const numberOfUse = ({ kind, place }: Pick<FoundUse, 'kind' | 'place'>): number => place.from * KINDS_OF_USE.length + KINDS_OF_USE.indexOf(kind);

/** What is said of an image whose folder is not known. */
export const NO_FOLDERS: Folders = { html: new Set(), pdf: new Set() };

/** The uses in a file as they stand there. */
const inOrder = (uses: ReadonlyMap<number, FoundUse>): FoundUse[] =>
  [...uses.values()].toSorted((one, other) => one.place.from - other.place.from);

/** What somebody wants to know of the uses. */
export interface UseQuestion {
  /**
   * Whether a use is one of them.
   *
   * @param use - One that was found.
   */
  readonly isAsked: (use: Pick<FoundUse, 'kind' | 'name'>) => boolean;
  /** Whether an image is looked for in the same folder in every setting. */
  readonly haveImagesOneFolder: boolean;
  /** Where there can be some that no reading had so far. */
  readonly left: PlacesLeft;
}

/** Collects uses, each place once. */
export class UseCollector {
  private readonly found = new Map<string, Map<number, FoundUse>>();
  private readonly joined = new WeakMap<FoundUse, { readonly html: Set<string>; readonly pdf: Set<string>; readonly targets: Set<string> }>();

  /** @param question - Which uses are looked for; all without it. */
  constructor(private readonly question?: UseQuestion) {}

  /**
   * Adds a use.
   *
   * @param use - The next one.
   */
  add(use: FoundUse): void {
    if (this.question?.isAsked(use) === false) return;
    if (this.isFinal(use)) this.question?.left.note(use.file, use.place);
    const uses = this.found.get(use.file) ?? new Map<number, FoundUse>();
    const key = numberOfUse(use);
    const before = uses.get(key);
    if (before === undefined) {
      this.found.set(use.file, uses.set(key, use));
      return;
    }
    // The document as it is comes before other settings, and what is shown before what is not. A text that is replaced
    // twice, as the title of a section for its id and for the page, needs one value.
    const isAsGood = before.isInDocument === use.isInDocument && (use.isShown || !before.isShown);
    const isBetter = isAsGood && typeof before.value !== 'string' && typeof use.value === 'string';
    if (isBetter) uses.set(key, use);
    else if (before.folders !== undefined && use.folders !== undefined) {
      uses.set(key, this.join(before, use, before.folders, use.folders));
    }
  }

  /** Puts together what two readings say of an image. The same sets grow with each of them, as there can be very many. */
  private join(before: FoundUse, use: FoundUse, folders: Folders, more: Folders): FoundUse {
    const known = this.joined.get(before);
    const { html, pdf, targets } = known ?? {
      html: new Set(folders.html),
      pdf: new Set(folders.pdf),
      targets: new Set(before.targets),
    };
    for (const folder of more.html) html.add(folder);
    for (const folder of more.pdf) pdf.add(folder);
    for (const target of use.targets ?? []) targets.add(target);
    if (known !== undefined && (before.isUnsure || !use.isUnsure)) return before;
    const all: FoundUse = {
      ...before,
      folders: { html, pdf },
      ...(targets.size > 0 && { targets }),
      ...(use.isUnsure && { isUnsure: true }),
    };
    this.joined.set(all, { html, pdf, targets });
    return all;
  }

  /** Whether no other reading can tell more of a use: a value that is missing here, or the folder of an image. */
  private isFinal({ kind, isInDocument, value, folders }: FoundUse): boolean {
    if (kind === 'image') return folders !== undefined && this.question?.haveImagesOneFolder === true;
    return isInDocument || typeof value === 'string' || kind === 'condition' || kind === 'include';
  }

  /** All of them, by file and in the order they stand there. */
  get byFile(): UsesByFile {
    return new Map([...this.found].map(([file, uses]) => [file, inOrder(uses)]));
  }
}
