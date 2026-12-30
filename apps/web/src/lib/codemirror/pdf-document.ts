import { DocumentReadings, type FilesOfReading, type KindOfUse, type ReadOptions, type UsesByFile } from '@asciidocollab/asciidoc-core';

/** A picture that a file shows, or could show. */
export interface ShownPicture {
  /** What the macro names, with the values of the attributes in it as far as they have one. */
  readonly target: string;
  /** The folders the PDF looks for it in, empty for one that no document shows. */
  readonly folders: readonly string[];
}

const IMAGES: ReadonlySet<KindOfUse> = new Set(['image']);

/** In how many places pictures are looked for beside the first one of each: a file can be included very often, each time with other names and folders. */
const MOST_OTHER_PLACES = 10_000;

/** What a PDF is made with of a document and the files around it. */
export interface PdfDocument {
  /** The paths of the files that the page and the PDF only show as they are written, such as code in a listing. */
  readonly verbatimPaths: readonly string[];
  /** What {@link headerInPdf} finds. */
  readonly header: ReadonlyMap<string, string>;
  /** The pictures in the files of the PDF, whatever condition stands around them. */
  readonly pictures: readonly ShownPicture[];
}

/**
 * Finds the attributes at the end of the header, where Asciidoctor PDF looks for the theme and the bibliography.
 *
 * @param content - The text of the document.
 * @param options - What it is read with for a PDF.
 * @returns The attributes. `pdf-theme` is empty where neither the project nor the header says anything of it, and missing
 *   where the header unsets it. A path from the folder of the document still starts with `{docdir}`.
 */
export const headerInPdf = (content: string, options: ReadOptions): ReadonlyMap<string, string> =>
  new DocumentReadings(content, { ...options, attributes: new Map([['pdf-theme', ''], ['docdir', '{docdir}'], ...(options.attributes ?? [])]) }).headerAttributes();

function shownPictures(uses: UsesByFile): readonly ShownPicture[] {
  let left = MOST_OTHER_PLACES;
  return [...uses.values()].flat().flatMap(({ name, targets = new Set([name]), folders }) => {
    const inPdf = [...(folders?.pdf ?? [])].slice(0, left + 1);
    const count = inPdf.length || 1;
    const shown = [...targets].slice(0, Math.max(1, Math.ceil(left / count)));
    left = Math.max(0, left - (shown.length * count - 1));
    return shown.map((target) => ({ target, folders: inPdf }));
  });
}

/**
 * Gets ready what a PDF is made with.
 *
 * @param readings - The readings of the document as the PDF has it.
 * @param inPdf - The files of the PDF.
 * @param onPage - Those of the page.
 * @param pathOf - Finds where a file is in the project, or null where nobody knows it.
 * @returns All of it. Between two steps something else may run.
 */
export function* pdfDocumentOf(readings: DocumentReadings, { files, examples }: FilesOfReading, onPage: FilesOfReading, pathOf: (file: string) => string | null): Generator<void, PdfDocument> {
  const texts = new Set(files.filter((file) => !examples.has(file)));
  return {
    verbatimPaths: [...new Set([...onPage.examples, ...examples])].flatMap((file) => (texts.has(file) ? [] : (pathOf(file) ?? []))),
    header: headerInPdf(readings.content, readings.options),
    pictures: shownPictures(yield* readings.usesOfLinesInSteps({ files: [...texts], kinds: IMAGES })),
  };
}
