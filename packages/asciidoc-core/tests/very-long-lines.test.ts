import { setFlagsFromString } from 'node:v8';
import { assembleIncludes, DocumentReadings } from '../src';

/** More of one kind than a pattern can pass in a process that no longer optimizes its patterns. */
const VERY_LONG = 4.5 * 2 ** 20;

// A process that has compiled very many patterns stops optimizing them. A pattern then keeps a place for each
// character it passes, and gives up after some four million.
beforeAll(() => setFlagsFromString('--no-regexp-optimization'));
afterAll(() => setFlagsFromString('--regexp-optimization'));

/** What a book becomes whose chapter has lines of nothing but one text, and an include by name after it. */
function bookWith(text: string): string {
  const files: Record<string, string> = { 'main.adoc': 'include::long.adoc[]\n\n:name: last\n\ninclude::{name}.adoc[]', 'long.adoc': `${text}\n\n* ${text}\n\nend`, 'last.adoc': 'last' };
  return assembleIncludes('main.adoc', {
    readFile: (path) => files[path] ?? null,
    resolveSandboxedPath: (_from, target) => ({ ok: true, path: target }),
    buildPlaceholder: (target) => target,
  }).content;
}

describe('a line of millions of characters', () => {
  it.each(['x', '1', 'i', '*', '.', '/', '=', '-', '|', '+', '_', ':', ';', '[', '{', '<', "'", '#', ' ', '\t'])('of %j is read like any other', (character) => {
    const long = character.repeat(VERY_LONG);
    const short = character.repeat(100);
    const reading = new DocumentReadings(`${long}\n\n* ${long}\n\nend`, { file: 'long.adoc' }).read(new Map(), true);

    expect(bookWith(long).replaceAll(long, short) === bookWith(short)).toBe(true);
    expect(reading.lineCount).toBe(5);
  });
});
