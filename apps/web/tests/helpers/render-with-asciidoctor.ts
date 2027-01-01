import { spawnSync } from 'node:child_process';
import path from 'node:path';
import type { RenderRequest, RenderResult } from '@/workers/render-protocol';

/**
 * Renders documents with the preview's own worker and the installed Asciidoctor.
 *
 * @param requests - What the preview or the export asks for, one for each document.
 * @returns What the worker answers for each, in order.
 */
export function answersOfAsciidoctor(requests: ReadonlyArray<Omit<RenderRequest, 'requestId'>>): RenderResult[] {
  const run = spawnSync(process.execPath, [path.join(__dirname, 'asciidoctor-worker-process.mjs')], {
    input: JSON.stringify(requests),
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    // Ends a render that never does, which the limit of a test cannot, as this call blocks.
    timeout: 50_000,
  });
  if (run.status !== 0) throw new Error(`Asciidoctor did not answer: ${String(run.error ?? run.signal ?? run.stderr)}`);
  return JSON.parse(run.stdout);
}

/**
 * Renders documents in the same way, for their pages alone.
 *
 * @param requests - What the preview or the export asks for, one for each document.
 * @returns The HTML of each, in order.
 */
export function renderWithAsciidoctor(requests: ReadonlyArray<Omit<RenderRequest, 'requestId'>>): string[] {
  return answersOfAsciidoctor(requests).map((result) => {
    if (result.html === null) throw new Error(String(result.error));
    return result.html;
  });
}
