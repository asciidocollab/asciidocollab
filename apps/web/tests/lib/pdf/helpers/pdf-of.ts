import type { PdfDocument } from '@/lib/codemirror/pdf-document';
import { inOneGo } from '@/lib/steps';
import { indexOf } from '../../codemirror/helpers/index-of';

/**
 * Finds what the PDF of a project is made with. Its main file is `main.adoc`, empty where it is not among the files.
 *
 * @param files - The texts by their paths.
 * @param options - The settings of the project.
 * @returns What it is made with.
 */
export function pdfOf(files: Readonly<Record<string, string>>, options: ReadonlyMap<string, string> = new Map()): PdfDocument {
  return inOneGo(indexOf('main.adoc', (id) => files[id] ?? '', (_from, target) => (target in files ? target : null), 'main.adoc', (id) => id, options).book.pdfInSteps());
}
