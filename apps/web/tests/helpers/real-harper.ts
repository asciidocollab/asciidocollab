import { readFileSync } from 'node:fs';
import path from 'node:path';
import { compileFunction } from 'node:vm';
import { build } from 'esbuild';

/** The harper.js module as the grammar worker imports it. */
export type HarperModule = typeof import('harper.js');

/** The installed engine, ready to hand to the code under test. */
export interface RealHarper {
  /** The harper.js module. */
  harper: HarperModule;
  /** The full WebAssembly engine as a data address, which `fetch` accepts in Node. */
  wasmUrl: string;
}

const webRoot = path.resolve(__dirname, '../..');

/**
 * Loads the installed harper.js, which Jest cannot import: it is an ES module, and Jest runs CommonJS
 * here. It is bundled in memory, so a test always runs the version in `package.json`.
 *
 * @returns The module and its engine.
 */
export async function loadRealHarper(): Promise<RealHarper> {
  const bundle = await build({
    stdin: { contents: "export * from 'harper.js'", resolveDir: webRoot },
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    // Only names the location of files this bundle never reads.
    define: { 'import.meta.url': '"file:///harper.js"' },
  });
  const loaded: { exports?: HarperModule } = {};
  compileFunction(bundle.outputFiles[0].text, ['module', 'exports', 'require'])(loaded, {}, require);
  if (!loaded.exports) throw new Error('The harper.js bundle exports nothing');
  const wasm = readFileSync(path.join(webRoot, 'node_modules/harper.js/dist/harper_wasm_bg.wasm'));
  return { harper: loaded.exports, wasmUrl: `data:application/wasm;base64,${wasm.toString('base64')}` };
}
