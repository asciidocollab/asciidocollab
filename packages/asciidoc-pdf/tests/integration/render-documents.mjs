/**
 * @file Renders whole projects through the built wasm engine, and says what their PDFs show.
 *
 * `node render-documents.mjs <output>`: standard input has a JSON list of `{ files, images?, attributes?, themePath? }`, with each
 * image in base64 and `main.adoc` as the document, and the output gets the list of `{ text, pictures, width,
 * messages } | { error }`. All are rendered in one warm VM. Poppler reads the PDFs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DOCUMENT = 'main.adoc';

const require = createRequire(import.meta.url);
const load = (...names) => require(path.join(PACKAGE_ROOT, 'dist', ...names));
const { createWasiBridge } = load('vm', 'wasi-bridge.js');
const { createRubyPdfVm } = load('vm', 'ruby-pdf-vm.js');
const { populateProject } = load('vfs', 'populate.js');
const { invokeConvert } = load('convert', 'invoke.js');

const scratch = mkdtempSync(path.join(tmpdir(), 'render-documents-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

/** Asks a tool of poppler about a PDF. */
function ask(tool, ...parameters) {
  const { status, stdout, stderr, error } = spawnSync(tool, parameters, { encoding: 'utf8' });
  if (status !== 0) throw new Error(`${tool}: ${error ?? stderr}`);
  return stdout;
}

function read(bytes) {
  const file = path.join(scratch, 'out.pdf');
  writeFileSync(file, bytes);
  return {
    text: ask('pdftotext', '-layout', file, '-').split('\n').map((line) => line.trim()).filter((line) => line !== ''),
    // Below two lines of headings.
    pictures: ask('pdfimages', '-list', file).trim().split('\n').length - 2,
    width: Math.round(Number(/Page size: +([\d.]+)/.exec(ask('pdfinfo', file))[1])),
  };
}

const module = await WebAssembly.compile(readFileSync(path.join(PACKAGE_ROOT, 'ruby', 'asciidoctor-pdf.wasm')));
const vm = createRubyPdfVm({ createBridge: () => createWasiBridge({ module }) });
await vm.warmup();

const answers = [];
for (const [index, { images = {}, attributes = {}, ...project }] of JSON.parse(readFileSync(0, 'utf8')).entries()) {
  const binaryAssets = Object.fromEntries(Object.entries(images).map(([name, bytes]) => [name, new Uint8Array(Buffer.from(bytes, 'base64'))]));
  const snapshot = { ...project, attributes, binaryAssets, rootPath: DOCUMENT, openPath: DOCUMENT, fontPaths: [] };
  populateProject(vm, snapshot);
  const result = await invokeConvert({ vm, request: { requestId: String(index), mode: 'export', snapshot, optimize: false } });
  answers.push(result.ok ? { ...read(result.bytes), messages: result.diagnostics.map(({ message }) => message) } : { error: result.error.message });
}
// The VM writes what it has to say to standard output as well.
writeFileSync(process.argv[2], JSON.stringify(answers));
