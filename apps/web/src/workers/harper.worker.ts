/**
 * @file The Harper grammar Web Worker: it owns the WASM engine and answers the {@link ToHarperWorker}
 * protocol, one message at a time. What the engine does is in `local-engine.ts`; this file only brings it
 * together with `harper.js` and the vendored binary.
 *
 * Every byte of Harper's WASM lives in THIS thread. The engine was previously driven through
 * `harper.js`'s own `WorkerLinter`, which does spawn a worker but also loads the binary on the caller's
 * thread (its RPC serializer rehydrates each `Lint` into main-thread WASM objects) — so the editor paid
 * a multi-hundred-millisecond stall while the reader typed, which is exactly what the live-preview
 * responsiveness spec catches. Owning the worker ourselves and shipping plain data back is what keeps
 * the checking off the typing path.
 *
 * Nothing here reaches the network beyond the same-origin vendored binary: no document text ever
 * egresses (Principle X).
 */

import * as harper from 'harper.js';
import { resolveHarperWasmUrl } from '../lib/codemirror/harper/wasm-url';
import { HarperEngineInitError } from '../lib/codemirror/harper/harper-engine';
import { createLocalEngine } from '../lib/codemirror/harper/local-engine';
import type {
  FromHarperWorker,
  HarperCall,
  HarperValue,
  ToHarperWorker,
} from '../lib/codemirror/harper/harper-worker-protocol';

// Absolute, same-origin URL: the binary is a vendored asset served from `public/`, and the engine fetches
// it from this worker's own thread. The proxy applies the reader's own dialect before any lint.
const engine = createLocalEngine(harper, resolveHarperWasmUrl(globalThis.location.origin), 'en-US');

/**
 * Serve one call.
 *
 * @param call - The call to serve.
 * @returns The value to answer with.
 * @throws {HarperEngineInitError} When the WASM engine cannot be loaded.
 */
async function serve(call: HarperCall): Promise<HarperValue> {
  switch (call.method) {
    case 'setup': {
      await engine.setup();
      return { method: 'setup', result: null };
    }
    case 'lint': {
      return { method: 'lint', result: await engine.lint(call.segmentText, call.ignored) };
    }
    case 'organizedLints': {
      return { method: 'organizedLints', result: await engine.organizedLints(call.segmentText) };
    }
    case 'importWords': {
      await engine.importWords([...call.words]);
      return { method: 'importWords', result: null };
    }
    case 'clearWords': {
      await engine.clearWords();
      return { method: 'clearWords', result: null };
    }
    case 'exportWords': {
      return { method: 'exportWords', result: await engine.exportWords() };
    }
    case 'setDialect': {
      await engine.setDialect(call.dialect);
      return { method: 'setDialect', result: null };
    }
    case 'getLintConfig': {
      return { method: 'getLintConfig', result: await engine.getLintConfig() };
    }
    case 'setLintConfig': {
      await engine.setLintConfig(call.config);
      return { method: 'setLintConfig', result: null };
    }
    case 'getLintDescriptions': {
      return { method: 'getLintDescriptions', result: await engine.getLintDescriptions() };
    }
    case 'dispose': {
      await engine.dispose();
      return { method: 'dispose', result: null };
    }
  }
}

/**
 * Describe a thrown value for the wire.
 *
 * @param error - Whatever was thrown.
 * @returns A human-readable message.
 */
function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// One call at a time, in the order they arrive: the engine is a single WASM instance, and the proxy
// relies on that order (the dialect it posts on spawn must land before the first lint).
let queue: Promise<void> = Promise.resolve();

onmessage = function (event: MessageEvent<ToHarperWorker>): void {
  const { id, call } = event.data;
  queue = queue.then(async () => {
    try {
      const value = await serve(call);
      postMessage({ id, ok: true, value } satisfies FromHarperWorker);
    } catch (error) {
      postMessage({
        id,
        ok: false,
        error: {
          code: error instanceof HarperEngineInitError ? 'engine-init-failed' : 'call-failed',
          message: describeError(error),
        },
      } satisfies FromHarperWorker);
    }
  });
};
