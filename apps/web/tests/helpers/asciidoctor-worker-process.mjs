/**
 * Renders documents with the preview's own worker and the installed Asciidoctor, in a process of its own, as the
 * Jest of this package cannot load Asciidoctor, an ES module. Reads a JSON list of render requests from standard
 * input and writes the list of the worker's answers.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const WEB = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const scratch = mkdtempSync(path.join(tmpdir(), 'asciidoctor-worker-process-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));

const outfile = path.join(scratch, 'worker.mjs');
await build({
  entryPoints: [path.join(WEB, 'src/workers/asciidoc-render.worker.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  // Asciidoctor's build for browsers, as in the app. It names modules of Node that it uses nowhere else.
  platform: 'browser',
  external: ['node:*'],
  logLevel: 'error',
  alias: { '@asciidocollab/asciidoc-core': path.join(WEB, '../../packages/asciidoc-core/src/index.ts') },
});

// What a worker finds in its global scope.
const answers = [];
globalThis.onmessage = null;
globalThis.postMessage = (answer) => answers.push(answer);
await import(pathToFileURL(outfile).href);

for (const [index, request] of JSON.parse(readFileSync(0, 'utf8')).entries()) {
  await globalThis.onmessage({ data: { requestId: index, ...request } });
}
process.stdout.write(JSON.stringify(answers));
