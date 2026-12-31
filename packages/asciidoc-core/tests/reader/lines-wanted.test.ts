import { differsByRender, DocumentReadings, MAY_NAME, type KindOfUse } from '../../src/reader';
import type { LinesWanted } from '../../src/reader/lines-wanted';
import { inOneGo } from '../../src/reader/steps';
import { linesWith } from '../../src/reader/lines-wanted';
import { optionsFor } from './reading';

const CHAPTERS = 60;

/** A book of many chapters, each with some lines below a condition. */
function bookWith(below: string): DocumentReadings {
  const names = Array.from({ length: CHAPTERS }, (_, index) => `c${index}.adoc`);
  const chapter = `== Part\n\n${'Text\n\n'.repeat(20)}ifdef::draft[]\n${below}\n\nendif::[]\n\nMore\n`;
  return new DocumentReadings(names.map((name) => `include::${name}[]\n\n`).join(''), optionsFor({ files: Object.fromEntries(names.map((name) => [name, chapter])) }));
}

const isWantedIn = (isWanted: LinesWanted | null, text: string): boolean[] => {
  const lines = text.split('\n');
  return lines.map((line, index) => isWanted?.(line, lines[index + 1]) ?? true);
};

/** How many lines are read for those that a condition leaves out of the chapters. */
const costOf = (below: string, isWanted: LinesWanted | null): number => {
  const readings = bookWith(below);
  readings.read(new Map(), true);
  const before = readings.linesRead;
  for (let index = 0; index < CHAPTERS; index++) inOneGo(readings.ownInSteps(`c${index}.adoc`, null, isWanted));
  return readings.linesRead - before;
};

describe('the lines that are worth a reading of their own', () => {
  test.each([
    'a:b c', ':a: b', '|a |:b: c', '|===\na|:b:\n|===', 'ifdef::x[:a: b]', '{set:a:b}', '{counter:a}', 'x {counter2:a}', '[[a]]', 'x [[a]]b', '[#a]', '[id=a]', 'anchor:a[]', '* [[[a]]] b', '[.b#a]#c#',
    '== T', '# T', 'T\n--', 'ifdef::x[== T]',
  ])('are those of `%s` for one who looks for names', (text) => {
    expect(isWantedIn(MAY_NAME, text)).toContain(text !== 'a:b c');
  });

  test('are not those of a text, an item or a listing for one who looks for names', () => {
    expect(isWantedIn(MAY_NAME, 'Text, and {more}\n\n* item\n\n----\ncode();\n\n----\ninclude::a.adoc[]\nimage::a.png[]\nifdef::x[]')).not.toContain(true);
  });

  test('are those with an image, or an entry that goes on, for one who looks for images', () => {
    expect(isWantedIn(linesWith(new Set(['image'])), 'image::a.png[]\nSee image:b.png[]\n:a: b \\\ntext\n== T')).toEqual([true, true, true, false, false]);
  });

  test('are all for one who looks for more', () => {
    const kinds: readonly KindOfUse[][] = [['reference'], ['image', 'definition']];
    expect(kinds.map((some) => linesWith(new Set(some)))).toEqual([null, null]);
  });

  test('are the only ones that are read again', () => {
    expect(costOf('Just text', null)).toBeGreaterThan(CHAPTERS);
    expect(costOf('Just text', MAY_NAME)).toBe(0);
    expect(costOf('== Draft', MAY_NAME)).toBeGreaterThan(CHAPTERS);
  });

  test('are read for many files at once', () => {
    const names = Array.from({ length: CHAPTERS }, (_, index) => `c${index}.adoc`);
    const files = Object.fromEntries(names.map((name, index) => [name, `ifdef::x${index}[]\n== Draft ${index}\n\nifdef::y[]\n[[in-${index}]]\nendif::[]\nifndef::y[]\n[[without-${index}]]\nendif::[]\nendif::[]\n\nifndef::z[]\nText\nendif::[]\n`]));
    const readings = new DocumentReadings(names.map((name) => `include::${name}[]\n\n`).join('') + 'Text\n\n'.repeat(2000), optionsFor({ files }));
    readings.read(new Map(), true);
    const before = readings.linesRead;
    for (const [index, name] of names.entries()) {
      const { readings: own } = inOneGo(readings.ownInSteps(name, null, MAY_NAME));
      expect(own.flatMap(({ headings }) => headings.map(({ heading }) => heading.title))).toEqual([`Draft ${index}`]);
      expect([5, 8].map((line) => own.some(({ lines }) => lines.has(line)))).toEqual([true, true]);
    }
    expect(readings.linesRead - before).toBeLessThan((CHAPTERS / 5) * before);
  });

  test('are found the same as with all others', () => {
    const readings = bookWith('Text\n\n== Draft\n\n[[here]]\nMore');
    const named = inOneGo(readings.ownInSteps('c1.adoc', null, MAY_NAME)).readings.flatMap(({ headings }) => headings.map(({ heading }) => heading.title));
    expect(named).toEqual(['Part', 'Draft']);
    expect(named).toEqual(readings.own('c1.adoc').readings.flatMap(({ headings }) => headings.map(({ heading }) => heading.title)));
  });

  test.each<KindOfUse>(['image', 'definition'])('cost nothing where no %s is left out', (kind) => {
    const readings = bookWith('Just text');
    readings.read(new Map(), true);
    const before = readings.linesRead;
    inOneGo(readings.usesOfLinesInSteps({ files: Array.from({ length: CHAPTERS }, (_, index) => `c${index}.adoc`), kinds: new Set([kind]) }));
    expect(readings.linesRead).toBe(before);
  });
});

describe('a document that is made for the page and for a PDF', () => {
  const RENDER = { backend: 'html5', 'backend-html5': '', basebackend: 'html', 'basebackend-html': '' };
  const readingsOf = (text: string, files?: Record<string, string>, before?: DocumentReadings): DocumentReadings => new DocumentReadings(text, optionsFor({ attributes: RENDER, files }), before);
  const hasSameFiles = (text: string, files?: Record<string, string>): boolean => readingsOf(text, files).hasSameFilesFor(differsByRender);

  test.each([
    ['no word of either', 'Text\n\n== Title'],
    ['a text for one of them', 'Text\n\nifdef::backend-pdf[]\nFor print, by {author}: 1.5 pages.\n\nendif::[]\n\nMore'],
    ['a text for one of them at the top', 'ifndef::backend-pdf[]\nFor the page\nendif::[]\n\nMore'],
    ['a text for one of them at the end', 'Text\n\nifdef::backend-pdf[]\nPrint\nendif::[]'],
    ['two of them', 'ifdef::backend-pdf[]\nPrint\nendif::[]\n\nifdef::backend-html5[]\nPage\nendif::[]\n\nMore'],
    ['a condition on something else around more than text', 'ifdef::draft[]\n:a: b\nendif::[]\n\nifdef::backend-pdf[]\nPrint\nendif::[]\n'],
  ])('has the same files with %s', (_, text) => {
    expect(hasSameFiles(text)).toBe(true);
  });

  test.each([
    ['an entry', 'ifdef::backend-pdf[]\n:a: b\nendif::[]\n'],
    ['an entry on the line of the condition', 'ifdef::backend-pdf[:a: b]\n'],
    ['an include', 'ifdef::backend-pdf[]\ninclude::a.adoc[]\nendif::[]\n'],
    ['a fence', 'ifdef::backend-pdf[]\n----\nendif::[]\n'],
    ['a text that sets something', 'ifdef::backend-pdf[]\nText {set:a:b}\nendif::[]\n'],
    ['an item', 'ifdef::backend-pdf[]\n1. One\nendif::[]\n'],
    ['a term', 'ifdef::backend-pdf[]\nterm:: text\nendif::[]\n'],
    ['a text that is joined to the one above', 'Text\nifdef::backend-pdf[]\nPrint\nendif::[]\n'],
    ['a text that is joined to the one below', 'ifdef::backend-pdf[]\nPrint\nendif::[]\n----\ncode\n----'],
    ['a condition right below', 'ifdef::backend-pdf[]\nPrint\nendif::[]\nifdef::draft[]\nMore\nendif::[]\n'],
    ['no end', 'ifdef::backend-pdf[]\nPrint'],
    ['its name in a target', 'include::a-{backend}.adoc[]'],
    ['its name in a condition', 'ifeval::["{backend}" == "pdf"]\n== Print\nendif::[]\n'],
  ])('is read for both of them with %s', (_, text) => {
    expect(hasSameFiles(`${text}\n`, { 'a.adoc': 'a' })).toBe(false);
  });

  test('is judged by what is new in it, where this is known of the text before', () => {
    const chapters = Array.from({ length: 40 }, (_, index) => `== Title ${index}\n\n${'Text\n\n'.repeat(30)}`).join('');
    const before = readingsOf(`ifdef::backend-pdf[]\n:a: b\nendif::[]\n\n${chapters}`);
    expect(before.hasSameFilesFor(differsByRender)).toBe(false);
    const answers = ['More', '== Title', 'ifdef::backend-pdf[]\nPrint\nendif::[]', 'ifdef::backend-pdf[]\n== Print\nendif::[]', 'For {backend}']
      .map((typed) => readingsOf(`ifdef::backend-pdf[]\n:a: b\nendif::[]\n\n${chapters}${typed}\n`, {}, before).hasSameFilesFor(differsByRender, before));
    expect(answers).toEqual([true, true, true, false, false]);
  });

  test('is judged by all of a condition that goes on for long, wherever something is typed in it', () => {
    const text = 'Text\n\n'.repeat(200);
    const book = (atTop: string, further: string): string => `ifndef::backend-pdf[]\n${atTop}${text}${further}${text}endif::[]\n\n${text}`;
    const before = readingsOf(book('', ''));
    before.hasSameFilesFor(differsByRender);
    const typed = 'include::a.adoc[]\n\n';
    for (const [atTop, further] of [[typed, ''], ['', typed]]) {
      const now = readingsOf(book(atTop, further), { 'a.adoc': 'a' }, before);
      expect([now.hasSameFilesFor(differsByRender), now.hasSameFilesFor(differsByRender, before)]).toEqual([false, false]);
    }
    expect(readingsOf(`${text}ifndef::draft[]\n:a: b\n\n${text}endif::[]\n`).hasSameFilesFor(differsByRender)).toBe(true);
  });

  test('is judged by the text of the file that has the condition', () => {
    expect(hasSameFiles('include::a.adoc[]\n', { 'a.adoc': 'ifdef::backend-pdf[]\nPrint\nendif::[]\n' })).toBe(true);
    expect(hasSameFiles('include::a.adoc[]\n', { 'a.adoc': 'ifdef::backend-pdf[]\n:a: b\nendif::[]\n' })).toBe(false);
  });
});
