import { spawnSync } from 'node:child_process';
import path from 'node:path';

/** A document, the files it can include, and the attributes it starts with. */
export interface DocumentWithFiles {
  readonly text: string;
  readonly files: Readonly<Record<string, string>>;
  readonly attributes: Readonly<Record<string, string>>;
  /** Whether to write a whole page, with the header around the text. */
  readonly standalone?: boolean;
}

/**
 * Converts documents with the installed Asciidoctor, which reads the files they include itself.
 *
 * @param documents - The documents.
 * @returns The HTML of each, in order.
 */
export function convertWithAsciidoctor(documents: readonly DocumentWithFiles[]): string[] {
  const run = spawnSync(process.execPath, [path.join(__dirname, 'asciidoctor-includes-process.mjs')], {
    input: JSON.stringify(documents),
    encoding: 'utf8',
    // This call blocks, so the time limit of a test cannot end it.
    timeout: 50_000,
  });
  if (run.status !== 0) throw new Error(`Asciidoctor did not answer: ${String(run.error ?? run.signal ?? run.stderr)}`);
  return JSON.parse(run.stdout);
}
