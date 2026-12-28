import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { requirePrerequisite } from './prerequisites';

// What an exported PDF looks like, read with the poppler tools. A theme that is not found is no error for the
// renderer: it draws a good PDF in its own style, so only the look of the page tells the two apart.

const ENGINE = path.join(process.cwd(), 'public', 'vendor', 'asciidoctor-pdf', 'asciidoctor-pdf.wasm');
/** Per channel, for the edges of letters that are blended with the paper. */
const TOLERANCE = 24;

/** One word on a page, in points from its top left. */
export interface PdfWord {
  text: string;
  left: number;
  right: number;
  height: number;
}

function hasPoppler(): boolean {
  try {
    execFileSync('pdftoppm', ['-v'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/**
 * Fails the running test when no PDF can be made or read here.
 *
 * @throws {Error} When the PDF engine or poppler is missing.
 */
export function requirePdfTools(): void {
  requirePrerequisite(existsSync(ENGINE), 'The Asciidoctor-PDF wasm engine is not vendored; build it with pnpm --filter @asciidocollab/asciidoc-pdf build:wasm.');
  requirePrerequisite(hasPoppler(), 'poppler-utils is not installed; pdftoppm, pdftotext and pdffonts read the exported PDF.');
}

/** The red, green and blue bytes of a picture `pdftoppm` wrote, after the four fields of its header. */
function pixelBytes(ppm: Buffer): Buffer {
  const header = /^P6\s+(?:#.*\n\s*)*\d+\s+\d+\s+\d+\s/.exec(ppm.toString('latin1', 0, 200));
  if (header === null) throw new Error('pdftoppm wrote no picture');
  return ppm.subarray(header[0].length);
}

/**
 * Counts the pixels of the first page that are drawn in a colour.
 *
 * @param pdfPath - The exported PDF.
 * @param colour - The red, green and blue to look for.
 * @returns How many pixels are that colour, or as good as.
 */
export function pixelsNear(pdfPath: string, colour: readonly [number, number, number]): number {
  const scratch = mkdtempSync(path.join(tmpdir(), 'pdf-pixels-'));
  try {
    execFileSync('pdftoppm', ['-r', '60', '-singlefile', pdfPath, path.join(scratch, 'page')]);
    const bytes = pixelBytes(readFileSync(path.join(scratch, 'page.ppm')));
    let count = 0;
    for (let offset = 0; offset + 2 < bytes.length; offset += 3) {
      if (colour.every((channel, index) => Math.abs(bytes[offset + index] - channel) <= TOLERANCE)) count += 1;
    }
    return count;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Finds a word of an exported PDF.
 *
 * @param pdfPath - The exported PDF.
 * @param text - The whole word.
 * @returns Its first place.
 * @throws {Error} When no page has it.
 */
export function wordOf(pdfPath: string, text: string): PdfWord {
  const page = execFileSync('pdftotext', ['-bbox', pdfPath, '-'], { encoding: 'utf8' });
  for (const [, left, top, right, bottom, word] of page.matchAll(/<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</g)) {
    if (word === text) return { text, left: Number(left), right: Number(right), height: Number(bottom) - Number(top) };
  }
  throw new Error(`“${text}” is on no page of ${pdfPath}`);
}

/**
 * Lists the fonts an exported PDF uses.
 *
 * @param pdfPath - The exported PDF.
 * @returns The report of `pdffonts`.
 */
export function fontsOf(pdfPath: string): string {
  return execFileSync('pdffonts', [pdfPath], { encoding: 'utf8' });
}
