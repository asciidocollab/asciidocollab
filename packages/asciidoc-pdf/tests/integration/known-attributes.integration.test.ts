/**
 * @file Holds the list of the names that have a meaning of their own against the sources of the engine that ships. A new
 * version that reads another attribute fails here, until the name is in the list of `asciidoc-core` or in the one below.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { hasMeaningOfItsOwn } from '@asciidocollab/asciidoc-core';

const TIMEOUT = 120_000;

/** What the sources read as an attribute that only a block, a macro or a list has, and words that only look like one. */
const OTHERS = new Set([
  'align alt arabic asciidoc attribution big checkbox checked citetitle cloaked-context coids colabswidth colcount colnumber colpcwidth cols colspan',
  'data-lang decimal default-alt depth docbook end epub extends fallback fit flip float format fragment frame grid guard halign hash height highlight',
  'hrows html icon id indent index invalid-header itemwidth keys labelwidth language latex latexmath levels line-comment line-through linenums lines link',
  'list loweralpha lowergreek lowerroman manpage menu menuitem merge name orientation page pages path pdf pdfmark pdfwidth playlist position poster',
  'preload refid reftext repeatcol rotate rowcount rowspan scale scaledwidth see see-also separator set size small start start_inline stripes style',
  'subject-stop submenus subs tableabswidth tablepcwidth tag tags target terms tex text textlabel theme top underline upperalpha upperroman url valign',
  'width window',
].flatMap((names) => names.split(' ')));

/** What the harness prints on its last line. */
interface NamesInSources {
  readonly files: Readonly<Record<string, number>>;
  readonly names: readonly string[];
}

const EXTENSIONS = path.join(__dirname, '../../ruby/extensions');

it('knows every attribute that Asciidoctor and Asciidoctor PDF read of a document', () => {
  const run = spawnSync(process.execPath, [path.join(__dirname, 'names-in-sources.mjs')], { encoding: 'utf8', timeout: TIMEOUT });
  expect(run.status).toBe(0);
  const { files, names }: NamesInSources = JSON.parse(run.stdout.slice(run.stdout.lastIndexOf('{"files"')));
  expect(Object.keys(files).filter((name) => /^asciidoctor-(?:pdf-)?\d/.test(name))).toHaveLength(2);
  expect(names).toEqual(expect.arrayContaining(['toc', 'pdf-theme', 'cellbgcolor']));
  expect(names.filter((name) => !hasMeaningOfItsOwn(name) && !OTHERS.has(name))).toEqual([]);
}, TIMEOUT);

it('knows every attribute that our own extensions read of a document', () => {
  const sources = readdirSync(EXTENSIONS, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.rb')).map((file) => readFileSync(path.join(EXTENSIONS, file), 'utf8'));
  const names = sources.flatMap((source) => [...source.matchAll(/\bdoc(?:ument)?\.attr\??[ (]'([a-z][\w-]*)'/g)].map(([, name]) => name));
  expect(names).toContain('per-chapter-toc');
  expect(names.filter((name) => !hasMeaningOfItsOwn(name))).toEqual([]);
});
