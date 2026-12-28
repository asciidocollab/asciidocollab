/**
 * @file Loads themes with the renderer in the built wasm engine, and writes down what it made of them.
 *
 * `node load-themes.mjs <input> <output>`: the input is `[{ files, theme }]`, the output has for each the
 * renderer's own theme table, ready for a document, or `{ error }`. Both are JSON.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, posix } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { createWasiBridge } = require(join(PACKAGE_ROOT, 'dist', 'vm', 'wasi-bridge.js'));
const { createRubyPdfVm } = require(join(PACKAGE_ROOT, 'dist', 'vm', 'ruby-pdf-vm.js'));

const RESULT = '/project/result.json';

/** Loading a theme with its parents and preparing it, as the converter does before it renders. */
const LOAD = String.raw`
require 'json'
require 'asciidoctor-pdf'
def load_case theme, dir
  loaded = Asciidoctor::PDF::ThemeLoader.load_theme theme, dir
  Asciidoctor::PDF::Converter.allocate.send :prepare_theme, loaded
  loaded.to_h.reject {|key| key == :__dir__ }
rescue
  { error: %(#{$!.class} #{$!.message}) }
end
`;

const cases = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const module = await WebAssembly.compile(readFileSync(join(PACKAGE_ROOT, 'ruby', 'asciidoctor-pdf.wasm')));
const vm = createRubyPdfVm({ createBridge: () => createWasiBridge({ module }) });
await vm.warmup();
vm.eval(LOAD);
const results = cases.map(({ files, theme }, index) => {
  const folder = `/project/case${index}`;
  for (const [path, text] of Object.entries(files)) vm.writeFile(posix.join(folder, path), new TextEncoder().encode(text));
  const names = [posix.basename(theme), posix.join(folder, posix.dirname(theme))].map((name) => JSON.stringify(name)).join(', ');
  vm.eval(`File.write '${RESULT}', (JSON.generate load_case ${names})`);
  return JSON.parse(new TextDecoder().decode(vm.readFile(RESULT)));
});
writeFileSync(process.argv[3], JSON.stringify(results));
