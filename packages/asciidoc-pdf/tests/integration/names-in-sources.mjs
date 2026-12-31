/**
 * @file Lists every name that the sources in the built wasm engine read, set or list as an attribute: those of
 * Asciidoctor and of Asciidoctor PDF.
 *
 * `node names-in-sources.mjs` prints `{ files, names }` as JSON, with how many files it went through.
 */

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const { createWasiBridge } = require(join(PACKAGE_ROOT, 'dist', 'vm', 'wasi-bridge.js'));
const { createRubyPdfVm } = require(join(PACKAGE_ROOT, 'dist', 'vm', 'ruby-pdf-vm.js'));

const RESULT = '/project/result.json';

const LIST = String.raw`
require 'json'
require 'asciidoctor-pdf'
roots = $LOAD_PATH.map(&:to_s).select {|path| path.include? 'asciido' }
files = roots.flat_map {|root| Dir.glob (File.join root, '**/*.rb') }.uniq
name = '([a-z][a-z0-9_-]*)'
patterns = [
  /(?:attr\??|attributes|attrs|_overrides|unspecified\?|key\?|delete|locked\?|set_attribute|\bset|\bget)[ (\[]{1,2}'#{name}'/,
  /^\s+#?'#{name}' => ['"&]/,
]
names = files.flat_map {|file| text = File.read file, encoding: 'UTF-8'; patterns.flat_map {|pattern| text.scan(pattern).flatten } }.uniq.sort
File.write '${RESULT}', (JSON.generate files: files.map {|file| file[/asciido[^\/]*/] }.tally, names: names)
`;

const module = await WebAssembly.compile(readFileSync(join(PACKAGE_ROOT, 'ruby', 'asciidoctor-pdf.wasm')));
const vm = createRubyPdfVm({ createBridge: () => createWasiBridge({ module }) });
await vm.warmup();
vm.eval(LIST);
process.stdout.write(new TextDecoder().decode(vm.readFile(RESULT)));
