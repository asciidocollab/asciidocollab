/**
 * @file Renders small documents, each with one kind of block, with many themes on the built wasm
 * engine, for the tests that hold what the theme editor says about the settings against it.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const HARNESS = path.join(__dirname, 'render-themes.mjs');
const FIXTURES = path.join(__dirname, 'fixtures', 'theme-facts');
/** How long one set of renders may take, on a slow machine too. */
export const TIMEOUT = 10 * 60 * 1000;

/** What came out of one render. */
export interface Render {
  /** The same for two themes that make the same PDF. */
  readonly digest?: string;
  readonly mediaBox?: string;
  /** Why there is no PDF. */
  readonly error?: string;
}

/** A theme as flat settings on top of the rich theme, each value as an author would write it. */
export type Settings = Readonly<Record<string, string>>;

/** The document that has the block a setting changes, by the first part of its name. */
const DOCUMENTS: Readonly<Record<string, readonly string[]>> = {
  text: ['base', 'prose', 'quotes', 'link', 'codespan', 'mark', 'kbd', 'button', 'menu', 'role', 'thematic-break'],
  abstract: ['abstract'],
  admonitions: ['admonition'],
  code: ['code', 'conum', 'callout-list', 'caption'],
  quotes: ['quote', 'verse'],
  blocks: ['example', 'sidebar'],
  lists: ['list', 'ulist', 'olist', 'description-list'],
  tables: ['table'],
  images: ['image', 'svg'],
  headings: ['heading'],
  'title-page': ['title-page'],
  running: ['header', 'footer'],
};

/** Where a setting shows, when that is not simply in the document for its part of the theme. */
export interface Context {
  readonly document?: string;
  /** What else the theme needs. */
  readonly settings?: Settings;
}

const HEADER_IMAGE = "'image:logo.svg[fit=none,pdfwidth=10]'";

/** The first name that fits decides. */
const CONTEXTS: readonly (readonly [settings: RegExp, context: Context])[] = [
  [/^page\.(size|columns)$/, { document: 'page', settings: { 'page.margin': '0' } }],
  [/^page\.column-gap$/, { document: 'page', settings: { 'page.columns': '2' } }],
  [/^page\.margin-(inner|outer)$/, { document: 'press' }],
  [/^base\.font-size$/, { document: 'tables' }],
  [/^base\.border-color$/, { document: 'blocks', settings: { 'sidebar.border-color': '~' } }],
  [/^thematic-break\.margin-top$/, { settings: { 'thematic-break.padding': '~' } }],
  [/^heading\.h[3-6]-margin-page-top$/, { document: 'tops' }],
  [/^heading\.h1-margin-top$/, { settings: { 'heading.part.break-before': 'auto' } }],
  [/^heading\.(h2-margin-top|min-height-after|part\.break-after)$/, { settings: { 'heading.chapter.break-before': 'auto' } }],
  [/^admonition\.label\.min-width$/, { document: 'admonitions' }],
  [/^admonition\.label\.text-align$/, { document: 'labels', settings: { 'admonition.label.min-width': '100' } }],
  [/^admonition\.label/, { document: 'labels' }],
  [/^code\.font-kerning$/, { settings: { 'code.font-family': 'Noto Serif' } }],
  [/^table\.(foot\.|head\.line-height)/, { document: 'plain-table' }],
  [/^table\.asciidoc-cell\.style$/, { settings: { 'table.font-size': '7' } }],
  [/^header\.image-vertical-align$/, { settings: { 'header.recto.left.content': HEADER_IMAGE, 'header.verso.left.content': HEADER_IMAGE } }],
  [/^footer\.image-vertical-align$/, { settings: { 'footer.recto.left.content': HEADER_IMAGE, 'footer.verso.left.content': HEADER_IMAGE } }],
];

/**
 * Find where a setting shows.
 *
 * @param key - Dotted name of the setting.
 * @returns The document, when it is not the usual one, and what else the theme needs.
 */
export const contextOf = (key: string): Context => CONTEXTS.find(([settings]) => settings.test(key))?.[1] ?? {};

/**
 * Name the document that has the block a setting changes.
 *
 * @param key - Dotted name of the setting.
 * @returns Its file name.
 */
export function documentOf(key: string): string {
  const [first] = key.split('.');
  const usual = Object.entries(DOCUMENTS).find(([, names]) => names.includes(first ?? ''))?.[0] ?? 'book';
  return `${contextOf(key).document ?? usual}.adoc`;
}

/** One theme file. The settings of a role and of an admonition icon count only as blocks of their own. */
function themeOf(settings: Settings): string {
  const lines = ['extends: ./rich-theme.yml'];
  const role: string[] = [];
  const icon: string[] = [];
  for (const [key, value] of Object.entries(settings)) {
    if (key === 'extends') lines[0] = `extends: ${value}`;
    else if (key.startsWith('role.')) role.push(`    ${key.replace('role.<name>.', '')}: ${value}`);
    else if (key.startsWith('admonition.icon.')) icon.push(`      ${key.replace('admonition.icon.<name>.', '')}: ${value}`);
    else lines.push(`${key.replace('<name>', 'tip').replace('<type>', 'disc').replaceAll(/[.-]/g, '_')}: ${value}`);
  }
  if (role.length > 0) lines.push('role:', '  warn:', ...role);
  if (icon.length > 0) lines.push('admonition:', '  icon:', '    tip:', ...icon);
  return `${lines.join('\n')}\n`;
}

/** Collects themes, and renders them all at once. */
export class Renders {
  private readonly cases = new Map<string, { readonly id: string; readonly theme: string; readonly document: string }>();
  private results: Readonly<Record<string, Render>> = {};

  /**
   * Ask for a render. The same one is made only once.
   *
   * @param document - File name of the document.
   * @param settings - What the theme sets on top of the rich theme.
   */
  add(document: string, settings: Settings): void {
    const id = this.idOf(document, settings);
    this.cases.set(id, { id, theme: themeOf(settings), document });
  }

  /** Render everything asked for. */
  run(): void {
    const folder = mkdtempSync(path.join(tmpdir(), 'theme-facts-'));
    try {
      const files = Object.fromEntries(readdirSync(FIXTURES).map((name) => [name, readFileSync(path.join(FIXTURES, name), 'utf8')]));
      const [input, output] = [path.join(folder, 'in.json'), path.join(folder, 'out.json')];
      writeFileSync(input, JSON.stringify({ files, cases: [...this.cases.values()] }));
      const { status, stderr } = spawnSync(process.execPath, [HARNESS, input, output], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT });
      if (status !== 0) throw new Error(`The renders did not finish: ${stderr.slice(-2000)}`);
      this.results = JSON.parse(readFileSync(output, 'utf8'));
    } finally {
      rmSync(folder, { recursive: true });
    }
  }

  /**
   * Look up a render after {@link run}.
   *
   * @param document - File name of the document.
   * @param settings - What the theme sets.
   * @returns What came out.
   */
  get(document: string, settings: Settings): Render {
    return this.results[this.idOf(document, settings)] ?? { error: 'not rendered' };
  }

  private idOf(document: string, settings: Settings): string {
    return `${document} ${JSON.stringify(settings)}`;
  }
}
