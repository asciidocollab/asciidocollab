/**
 * @file Renders one book with many themes through the built wasm engine, and says what came out.
 *
 * `node render-themes.mjs <input> <output>`: the input is `{ files, fonts?, cases: [{ id, theme,
 * document, themePath? }] }`, with each font in base64 and `null` for no theme, the output `{ [id]:
 * { digest, mediaBox } | { error } }`, both as JSON. Two themes that make the same PDF have the same digest. The cases are shared out among a few threads. Each has a warm VM and
 * replaces it after a number of renders: an old one gets slow, and then fails.
 */

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RENDERS_PER_VM = 20;
/** Each VM takes about half a gigabyte. */
const MOST_THREADS = 8;
const THEME = 'case-theme.yml';

const require = createRequire(import.meta.url);
const load = (...path) => require(join(PACKAGE_ROOT, 'dist', ...path));

/** Render every case of one thread, and send back what came out. */
async function renderCases({ module, files, fonts = {}, cases }) {
  const binaryAssets = Object.fromEntries(Object.entries(fonts).map(([path, bytes]) => [path, new Uint8Array(Buffer.from(bytes, 'base64'))]));
  const { createWasiBridge } = load('vm', 'wasi-bridge.js');
  const { createRubyPdfVm } = load('vm', 'ruby-pdf-vm.js');
  const { populateProject } = load('vfs', 'populate.js');
  const { invokeConvert } = load('convert', 'invoke.js');
  const results = {};
  for (let start = 0; start < cases.length; start += RENDERS_PER_VM) {
    const vm = createRubyPdfVm({ createBridge: () => createWasiBridge({ module }) });
    await vm.warmup();
    for (const { id, theme, document, themePath = THEME } of cases.slice(start, start + RENDERS_PER_VM)) {
      const themed = theme === null ? { files } : { files: { ...files, [themePath]: theme }, themePath };
      const snapshot = { ...themed, binaryAssets, rootPath: document, openPath: document, fontPaths: Object.keys(binaryAssets), attributes: {} };
      populateProject(vm, snapshot);
      try {
        const result = await invokeConvert({ vm, request: { requestId: id, mode: 'export', snapshot, optimize: false } });
        results[id] = result.ok
          ? { digest: createHash('sha256').update(result.bytes).digest('hex'), mediaBox: /\/MediaBox \[([^\]]*)\]/.exec(Buffer.from(result.bytes).toString('latin1'))?.[1] }
          : { error: result.error.message };
      } catch (error) {
        results[id] = { error: String(error) };
      }
    }
    vm.dispose();
  }
  return results;
}

async function main(input, output) {
  const { files, fonts, cases } = JSON.parse(readFileSync(input, 'utf8'));
  const module = await WebAssembly.compile(readFileSync(join(PACKAGE_ROOT, 'ruby', 'asciidoctor-pdf.wasm')));
  const threads = Math.max(1, Math.min(MOST_THREADS, availableParallelism() - 1, Math.ceil(cases.length / 10)));
  const parts = await Promise.all(
    Array.from(
      { length: threads },
      (_, thread) =>
        new Promise((resolve, reject) => {
          const worker = new Worker(new URL(import.meta.url), {
            workerData: { module, files, fonts, cases: cases.filter((_case, index) => index % threads === thread) },
          });
          worker.once('message', resolve);
          worker.once('error', reject);
        }),
    ),
  );
  writeFileSync(output, JSON.stringify(Object.assign({}, ...parts)));
}

if (isMainThread) await main(process.argv[2], process.argv[3]);
else parentPort.postMessage(await renderCases(workerData));
