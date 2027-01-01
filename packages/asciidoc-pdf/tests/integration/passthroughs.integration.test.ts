/**
 * @file Holds that the PDF leaves out a passthrough where it stands in itself, and shows all others.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const TIMEOUT = 5 * 60 * 1000;

/** Runs a script beside this one, which writes its answer to the file it is given. */
function answerOf(script: string, input = ''): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'passthroughs-'));
  try {
    const output = path.join(folder, 'out.json');
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, script), output], {
      input, encoding: 'utf8', stdio: ['pipe', 'ignore', 'pipe'], timeout: TIMEOUT,
    });
    if (status !== 0) throw new Error(`${script}: ${stderr.slice(-2000)}`);
    return readFileSync(output, 'utf8');
  } finally {
    rmSync(folder, { recursive: true });
  }
}

describe('the guard for passthroughs', () => {
  it('leaves out those in themselves, and nothing else however often or deep it stands', () => {
    expect(JSON.parse(answerOf('passthroughs.mjs'))).toEqual({
      'within others': '1 (aa) 2 a',
      'in themselves': 'a??pass?? bc??pass??',
      'again': 'a??pass??a??pass??',
      'many deep': `${'.'.repeat(41)}a`,
      'of an unknown number': '??pass??',
      'none': '',
    });
  }, TIMEOUT);
});

describe('the PDF of a document with passthroughs or written pictures', () => {
  const PICTURE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
  /** Each picture counts twice, as it has a mask. */
  const DOCUMENTS = [
    ['plus signs around a macro', 'one +two pass:[three]+ pass:q[*four*]', ['one two three four', '1'], 0],
    ['a picture in an attribute, in a block and in a text', `:logo: ${PICTURE}\n:same: {logo}\n\nimage::{logo}[]\n\none image:{same}[]`, ['one', '1'], 4],
  ] as const;
  let pdfs: ReadonlyArray<{ readonly text: readonly string[]; readonly pictures: number; readonly messages: readonly string[] }>;
  beforeAll(() => {
    pdfs = JSON.parse(answerOf('render-documents.mjs', JSON.stringify(DOCUMENTS.map(([, text]) => ({ files: { 'main.adoc': text } })))));
  }, TIMEOUT);

  it.each(DOCUMENTS.map(([what, , text, pictures], index) => ({ what, text, pictures, index })))('shows all of it: $what', ({ text, pictures, index }) => {
    expect(pdfs[index]).toMatchObject({ text, pictures, messages: [] });
  });
});
