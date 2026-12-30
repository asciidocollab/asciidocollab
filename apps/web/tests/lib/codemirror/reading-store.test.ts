import type { ReadOptions } from '@asciidocollab/asciidoc-core';
import { ReadingStore } from '@/lib/codemirror/reading-store';

const LINES = Array.from({ length: 200 }, (_, index) => `== Title ${3 * index}\n\nText.\n`).join('\n');

const MAIN: ReadOptions = { file: 'main.adoc' };

/** Reads a document through a store, and counts the lines that takes. */
function readThrough(store: ReadingStore, use: 'book' | 'open' | 'pdf', content: string, options: ReadOptions = MAIN, file?: string) {
  const readings = store.readingsOf(use, content, options, file);
  const before = readings.linesRead;
  readings.read(new Map(), true);
  return { readings, linesRead: readings.linesRead - before };
}

describe('ReadingStore', () => {
  it('gives the same readings while nothing is another', () => {
    const store = new ReadingStore();
    const { readings } = readThrough(store, 'book', LINES);
    expect(store.readingsOf('book', LINES, MAIN)).toBe(readings);
    // The open file is the main file: what the book knows is enough.
    expect(store.readingsOf('open', LINES, MAIN, 'main.adoc')).toBe(readings);
  });

  it.each([
    ['the text', `${LINES}\nmore`, {}],
    ['a setting', LINES, { attributes: new Map([['draft', '']]) }],
    ['a name nobody may set', LINES, { locked: new Set(['draft']) }],
    ['a name that is unset above', LINES, { unset: new Set(['figure-caption']) }],
    ['the name of the file', LINES, { file: 'other.adoc' }],
  ])('makes new ones where %s is another', (_, content, options) => {
    const store = new ReadingStore();
    const { readings } = readThrough(store, 'book', LINES);
    expect(store.readingsOf('book', content, { ...MAIN, ...options })).not.toBe(readings);
  });

  it('reads a changed text again only around the change, for each use from what is known of the book', () => {
    const store = new ReadingStore();
    expect(readThrough(store, 'book', LINES).linesRead).toBeGreaterThan(600);
    const changed = LINES.replace('Title 300', 'Title 300 b');
    expect(readThrough(store, 'open', changed, MAIN, 'main.adoc').linesRead).toBeLessThan(200);
    expect(readThrough(store, 'open', changed.replace('b\n', 'bc\n'), MAIN, 'main.adoc').linesRead).toBeLessThan(200);
  });

  it('starts from the book again when another file is open, or after it was told to forget', () => {
    const store = new ReadingStore();
    readThrough(store, 'book', LINES);
    const other = `= Other\n\n${LINES}`;
    const { readings } = readThrough(store, 'open', other, MAIN, 'one.adoc');
    expect(store.readingsOf('open', other, MAIN, 'one.adoc')).toBe(readings);
    expect(store.readingsOf('open', other, MAIN, 'two.adoc')).not.toBe(readings);
    const { readings: pdf } = readThrough(store, 'pdf', other);
    expect(store.readingsOf('pdf', other, MAIN)).toBe(pdf);
    store.forget('pdf');
    expect(store.readingsOf('pdf', other, MAIN)).not.toBe(pdf);
  });
});
