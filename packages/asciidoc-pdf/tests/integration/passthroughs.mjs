/**
 * @file Asks the guard for passthroughs by itself, in the built wasm engine.
 *
 * `node passthroughs.mjs <output>` writes what it answers as JSON. The passthroughs are put into their table by hand.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const load = (...names) => require(join(PACKAGE_ROOT, 'dist', ...names));
const { createWasiBridge } = load('vm', 'wasi-bridge.js');
const { createRubyPdfVm } = load('vm', 'ruby-pdf-vm.js');
const { PASSTHROUGH_GUARD } = load('convert', 'passthrough-guard.js');

const RESULT = '/project/result.json';

const ASK = String.raw`
require 'json'
require 'asciidoctor-pdf'
# Twice, as the module is defined for each document anew.
2.times { eval ${JSON.stringify(PASSTHROUGH_GUARD).replaceAll('#', String.raw`\#`)} }

def slot(number)
  Asciidoctor::Substitutors::PASS_START + number.to_s + Asciidoctor::Substitutors::PASS_END
end

block = Asciidoctor.load('Text', safe: :safe).blocks[0]
put_back = lambda do |*texts, last|
  block.instance_variable_get(:@passthroughs).replace(texts.map { |text| { text: text, subs: [] } })
  block.restore_passthroughs(last)
end
answers = {
  'within others' => put_back.call('a', "(#{slot(0)}#{slot(0)})", "1 #{slot(1)} 2 #{slot(0)}"),
  'in themselves' => put_back.call("a#{slot(0)}", "b#{slot(2)}", "c#{slot(1)}", "#{slot(0)} #{slot(1)}"),
  'again' => put_back.call("a#{slot(0)}", "#{slot(0)}#{slot(0)}"),
  'many deep' => put_back.call('a', *(0..40).map { |number| ".#{slot(number)}" }, slot(41)),
  'of an unknown number' => put_back.call(slot(5)),
  'none' => put_back.call(''),
}
File.write '${RESULT}', JSON.generate(answers)
`;

const module = await WebAssembly.compile(readFileSync(join(PACKAGE_ROOT, 'ruby', 'asciidoctor-pdf.wasm')));
const vm = createRubyPdfVm({ createBridge: () => createWasiBridge({ module }) });
await vm.warmup();
vm.eval(ASK);
// The VM writes what it has to say to standard output as well.
writeFileSync(process.argv[2], vm.readFile(RESULT));
