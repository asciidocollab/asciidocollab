/**
 * @file Holds that a PDF has each attribute with the value it has at its line, and the theme its header names.
 *
 * The app hands the engine only what the project sets. All else the engine reads in the document, as Asciidoctor PDF does
 * by itself. Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

interface Project {
  readonly files: Readonly<Record<string, string>>;
  /** The images in base64. */
  readonly images?: Readonly<Record<string, string>>;
  readonly attributes?: Readonly<Record<string, string>>;
  readonly themePath?: string;
}

interface Pdf {
  readonly text: readonly string[];
  readonly pictures: number;
  readonly width: number;
  readonly messages: readonly string[];
  readonly error?: string;
}

const TIMEOUT = 5 * 60 * 1000;

const PIXELS = [
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC',
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYPgPAAEDAQAIicLsAAAAAElFTkSuQmCC',
];

/** Widths in points: that of a page of the size A6, and that of A4, which a document without a theme gets. */
const [A6, A4] = [298, 595];
const THEME = 'extends: default\npage:\n  size: A6\n';

const PROJECTS = {
  'an attribute with two values': { files: { 'main.adoc': '= Guide\n:product: A\n\nOne {product}.\n\n:product: B\n\nTwo {product}.\n' } },
  'a chapter with a folder for its pictures': {
    files: { 'main.adoc': '= Guide\n:imagesdir: images\n\nimage::m.png[]\n\ninclude::ch.adoc[]\n', 'ch.adoc': ':imagesdir: ch/pics\n\nimage::p.png[]\n' },
    images: { 'images/m.png': PIXELS[0], 'ch/pics/p.png': PIXELS[1] },
  },
  'numbers from some place on': { files: { 'main.adoc': '= Guide\n\n== Preface\n\nText.\n\n:sectnums:\n\n== Chapter\n\nMore.\n' } },
  'what the project sets, below what the header sets': { files: { 'main.adoc': '= Guide\n:product: Own\n\n{product} {maker}\n' }, attributes: { product: 'Lamp@', maker: 'Aura@' } },
  'a theme in a folder': { files: { 'main.adoc': '= Guide\n:pdf-theme: themes/corp-theme.yml\n\nText.\n', 'themes/corp-theme.yml': THEME }, themePath: 'themes/corp-theme.yml' },
  'a theme by its name': { files: { 'main.adoc': '= Guide\n:pdf-theme: corp\n:pdf-themesdir: {docdir}/themes\n\nText.\n', 'themes/corp-theme.yml': THEME }, themePath: 'themes/corp-theme.yml' },
  'a theme of the project': { files: { 'main.adoc': '= Guide\n\nText.\n', 'themes/corp-theme.yml': THEME }, attributes: { 'pdf-theme': 'themes/corp-theme.yml@' }, themePath: 'themes/corp-theme.yml' },
  'a theme that comes with the engine': { files: { 'main.adoc': '= Guide\n:pdf-theme: default-sans\n\nText.\n', 'themes/corp-theme.yml': THEME } },
  'a theme that is not there': { files: { 'main.adoc': '= Guide\n:pdf-theme: gone-theme.yml\n\nText.\n', 'themes/corp-theme.yml': THEME } },
} satisfies Readonly<Record<string, Project>>;

let rendered: ReadonlyMap<string, Pdf>;

beforeAll(() => {
  const folder = mkdtempSync(path.join(tmpdir(), 'document-attributes-'));
  try {
    const output = path.join(folder, 'out.json');
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, 'render-documents.mjs'), output], {
      input: JSON.stringify(Object.values(PROJECTS)), encoding: 'utf8', stdio: ['pipe', 'ignore', 'pipe'], timeout: TIMEOUT,
    });
    if (status !== 0) throw new Error(`Nothing was rendered: ${stderr.slice(-2000)}`);
    const pdfs: readonly Pdf[] = JSON.parse(readFileSync(output, 'utf8'));
    rendered = new Map(Object.keys(PROJECTS).map((name, index) => [name, pdfs[index]] as const));
  } finally {
    rmSync(folder, { recursive: true });
  }
}, TIMEOUT);

function pdfOf(name: keyof typeof PROJECTS): Pdf {
  const pdf = rendered.get(name);
  if (pdf === undefined || pdf.error !== undefined) throw new Error(pdf?.error ?? 'not rendered');
  return pdf;
}

describe('an attribute of a document in its PDF', () => {
  it('has the value of its line', () => {
    expect(pdfOf('an attribute with two values').text).toEqual(expect.arrayContaining(['One A.', 'Two B.']));
  });

  it('decides about the folder of the pictures below it alone', () => {
    expect(pdfOf('a chapter with a folder for its pictures')).toMatchObject({ pictures: 2, messages: [] });
  });

  it('numbers the sections below it alone', () => {
    expect(pdfOf('numbers from some place on').text).toEqual(expect.arrayContaining(['Preface', '1. Chapter']));
  });

  it('wins over that of the project', () => {
    expect(pdfOf('what the project sets, below what the header sets').text).toContain('Own Aura');
  });
});

describe('the theme of a PDF', () => {
  it.each(['a theme in a folder', 'a theme by its name', 'a theme of the project'] as const)('is %s', (name) => {
    expect(pdfOf(name)).toMatchObject({ width: A6, messages: [] });
  });

  it('is one that comes with the engine where the header names it', () => {
    expect(pdfOf('a theme that comes with the engine')).toMatchObject({ width: A4, messages: [] });
  });

  it('is that of the engine where the header names one that is not there, which is said', () => {
    expect(pdfOf('a theme that is not there')).toMatchObject({ width: A4, messages: ['The theme "gone-theme.yml" is not there. The PDF has the default theme.'] });
  });
});
