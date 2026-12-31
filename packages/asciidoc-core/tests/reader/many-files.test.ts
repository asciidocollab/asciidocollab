import { DocumentReadings, MAY_NAME, type FoundUse } from '../../src/reader';
import { inOneGo } from '../../src/reader/steps';
import { heldInMemory } from './heap';
import { MAIN, optionsFor } from './reading';
import { workOf } from './work';

type FileOf = (index: number) => string;

/** A book that includes some files, each made by its number, with a line behind them. */
const bookOf = (count: number, fileOf: FileOf): DocumentReadings => {
  const files = Object.fromEntries(Array.from({ length: count }, (_, index) => [`c${index}.adoc`, fileOf(index)]));
  return new DocumentReadings(`= Book\n\n${Object.keys(files).map((file) => `include::${file}[]\n\n`).join('')}{x}\n`, optionsFor({ files }));
};

/** Finds the readings of each of the files, the names in them and what they set, as an index does. */
function* readAllInSteps(readings: DocumentReadings, count: number): Generator<void, void> {
  const files = Array.from({ length: count }, (_, index) => `c${index}.adoc`);
  for (const file of files) for (const { reading } of (yield* readings.ownInSteps(file, null, MAY_NAME)).readings) yield* readings.idsOfInSteps(reading);
  yield* readings.usesOfLinesInSteps({ files, kinds: new Set(['definition']) });
}

function readAll(readings: DocumentReadings, count: number): DocumentReadings {
  inOneGo(readAllInSteps(readings, count));
  return readings;
}

const KINDS: ReadonlyArray<readonly [string, FileOf]> = [
  ['of which only the book shows blank lines', (index) => `ifdef::q[]\nifdef::r${index}[]\n:x: 1\nendif::[]\nendif::[]\n`],
  ['with the same condition in all', (index) => `ifdef::q[]\n:x: ${index}\nendif::[]\n`],
  ['with one of ten conditions', (index) => `ifdef::q${index % 10}[]\n:x: ${index}\nendif::[]\n`],
  ['with a condition of its own', (index) => `ifdef::q${index}[]\n:x: 1\nendif::[]\n`],
  ['with two conditions of its own', (index) => `ifdef::q${index}[]\nifdef::p${index}[]\n:x: 1\nendif::[]\nendif::[]\n`],
  ['with text around its condition', (index) => `Text ${index}.\n\nifdef::q${index}[]\n:x: 1\nendif::[]\n\nMore.\n`],
  ['with its condition within one that all have', (index) => `Text ${index}.\n\nifdef::q[]\n\nifdef::r${index}[]\n:x: 1\nendif::[]\n\nendif::[]\n\nMore.\n`],
];

describe('a book of many small files', () => {
  it('reads only what is around the conditions of each once the readings of all together take too much memory', () => {
    const count = 100;
    const large = { 'a.adoc': `// tag::t[]\nword\n// end::t[]\n${'\n'.repeat(10_000)}// tag::t[]\nword\n// end::t[]\n`, 'b.adoc': Array.from({ length: 1500 }, (_, index) => `ifdef::x${index}[]\ninclude::a.adoc[tag=t]\nendif::[]\n\nword\n\n`).join('') };
    const files = { ...large, ...Object.fromEntries(Array.from({ length: count }, (_, index) => [`c${index}.adoc`, `ifdef::q${index}[]\nword\nendif::[]\n`])) };
    const text = `include::b.adoc[]\n\n${Array.from({ length: count }, (_, index) => `include::c${index}.adoc[]\n\n`).join('')}${'word\n\n'.repeat(5000)}`;
    const readings = new DocumentReadings(text, optionsFor({ files }));
    expect(readings.own('b.adoc').isExact).toBe(false);
    const { linesRead } = readings;
    for (let index = 0; index < count; index++) expect(readings.own(`c${index}.adoc`).readings).toHaveLength(2);
    expect(readings.linesRead - linesRead).toBeLessThan(200 * count);
  });

  it.each(KINDS)('takes twice as much work for twice as many: %s', (_, fileOf) => {
    const [few, many] = [100, 200].map((count) => workOf(() => readAll(bookOf(count, fileOf), count)));
    expect(many).toBeLessThan(2.6 * few);
  });

  it.each(KINDS)('takes twice as much memory for twice as many: %s', (_, fileOf) => {
    const [few, many] = [100, 200].map((count) => heldInMemory(() => readAll(bookOf(count, fileOf), count), () => null).bytes);
    expect(many).toBeLessThan(2.6 * few);
  });

  it('has the readings of its own for each of them', () => {
    const count = 40;
    const readings = readAll(bookOf(count, (index) => `ifdef::q${index}[]\nifdef::p${index}[]\n:x: 1\nword\nendif::[]\n\nifdef::r${index}[]\n:y: 1\nendif::[]\nendif::[]\n`), count);
    for (let index = 0; index < count; index++) {
      const [q, p, r] = ['q', 'p', 'r'].map((name) => `${name}${index}`);
      expect(readings.own(`c${index}.adoc`).readings.map(({ reading, lines }) => [[...reading.answers.keys()], [...lines]])).toEqual([[[], [1, 10, 11]], [[q], [2, 5, 6, 7, 9]], [[q, p], [3, 4]], [[q, r], [8]]]);
    }
  });
});

const usesOf = (text: string): unknown[] =>
  [...inOneGo(new DocumentReadings(text, optionsFor()).usesInEverySettingInSteps()).get(MAIN) ?? []].map(({ kind, name, value, folders, isShown }: FoundUse) => [kind, name, value, folders, isShown]);

/** What a document has without the places of it. */
function shownOf(text: string): unknown[] {
  const { events, markup, attributes } = new DocumentReadings(text, optionsFor()).read(new Map(), true);
  return [
    events.map((event) => [event.type, ...(event.type === 'anchor' ? [event.id] : []), ...(event.type === 'heading' ? [event.title, event.id] : [])]),
    markup.map(({ lines, isShown, substitutions }) => [lines.map(({ text: line }) => line), isShown, substitutions]), [...attributes],
  ];
}

/** Some lines that one more condition stands around. */
const within = (outer: string, text: string): string => `${outer}\nifdef::p[]\n${text}\nendif::[]\nendif::[]`;

/** How many titles an index finds in a file. */
const titlesIn = (readings: DocumentReadings, file: string): number => inOneGo(readings.ownInSteps(file, null, MAY_NAME)).readings.reduce((sum, { headings }) => sum + headings.length, 0);

describe('a manual for some editions', () => {
  const editions = ['enterprise', 'hosted', 'community', 'cloud', 'edge', 'trial'];
  const text = 'About {product}.\n\n'.repeat(30);
  const products = editions.map((edition) => `ifdef::${edition}[]\n:product: Lamp ${edition}\n:product-${edition}: x\nendif::[]\n`).join('');

  /** A chapter with a title for one edition, one for all others, and one for the first where it is not the next edition too. */
  const chapterOf = (index: number): string => {
    const [one, other] = [index, index + 1].map((number) => editions[number % editions.length]);
    const own = `ifndef::${other}[]\n=== Own servers ${index}\n\nText\n\nendif::[]\n`;
    return `== Chapter ${index}\n\n${text}ifndef::${one}[]\n=== Not in ${one} ${index}\n\nendif::[]\n${text}ifdef::${one}[]\n=== Only ${one} ${index}\n\n${text}${own}endif::[]\n\n${text}`;
  };

  it('has each title that one of them shows, however many chapters there are', () => {
    const files = Object.fromEntries(Array.from({ length: 40 }, (_, index) => [`c${index}.adoc`, chapterOf(index)]));
    const readings = new DocumentReadings(`= Manual\n\n${products}\n${Object.keys(files).map((file) => `include::${file}[]\n\n`).join('')}`, optionsFor({ files }));
    expect(Object.keys(files).map((file) => titlesIn(readings, file))).toEqual(Object.keys(files).map(() => 4));
  });

  it.each([[40, 'as it is', ['', '']], [40, 'with a condition around it', ['ifndef::old[]\n', '\nendif::[]\n']], [90, 'as it is', ['', '']]])('has them where all %i chapters stand in one file, %s', (count, _, [above, below]) => {
    const readings = new DocumentReadings(`${above}= Manual\n\n${products}\n${Array.from({ length: count }, (__, index) => chapterOf(index)).join('')}${below}`, optionsFor());
    expect(titlesIn(readings, MAIN)).toBe(1 + 4 * count);
  });
});

describe('the reading of a line within some conditions', () => {
  const far = `\n\n${'word\n\n'.repeat(1000)}`;

  it.each([
    ['where the first one alone leaves out another place of the second', `${within('ifndef::q[]', 'one')}${far}${within('ifdef::q[]', 'two')}`],
    ['where both stand at two places', `${within('ifdef::q[]', 'one')}${far}${within('ifdef::q[]', 'two')}`],
    ['below a condition within one more', `ifdef::q[]\n${within('ifdef::r[]', 'one')}\nendif::[]${far}${within('ifdef::q[]', 'two')}`],
    ['with a third one that stands further up as well', `ifdef::r[]\none\nendif::[]${far}${within('ifdef::q[]', 'ifdef::r[]\ntwo\nendif::[]')}`],
    ['with a third one that stands further up within the first', `ifdef::q[]\nifdef::r[]\none\nendif::[]\nendif::[]${far}${within('ifdef::q[]', 'ifdef::r[]\ntwo\nendif::[]')}`],
  ])('is read once for the lines around it: %s', (_, text) => {
    const readings = new DocumentReadings(text, optionsFor());
    readings.read(new Map(), true);
    const { linesRead } = readings;
    const line = text.split('\n').indexOf('two') + 1;
    const own = readings.own(MAIN).readings.findLast(({ lines }) => lines.has(line));
    expect([[...own?.reading.answers.keys() ?? []].toSorted(), own?.reading.lines.get(MAIN)?.slice(line - 3, line + 2)]).toEqual([[...new Set(text.slice(text.lastIndexOf('word')).match(/(?<=def::)./g))].toSorted(), ['directive', 'directive', 'text', 'directive', 'directive']]);
    expect(readings.linesRead - linesRead).toBeLessThan(3000);
  });
});

describe('a long run of blank lines', () => {
  it.each([
    ['below entries', ':x: 1\n:y: {x}\n<BLANK>{y}'], ['between entries', ':x: 1\n<BLANK>:y: {x}\n<BLANK>{y}'],
    ['below an entry with an image in its value', ':imagesdir: a\n:p: image:p.png[]\n<BLANK>:imagesdir: b\n\n{p}\n\nimage::q.png[]'],
    ['below what says something of a block', '[#i,subs=-attributes]\n.Title\n<BLANK>word {x}'], ['between that and an entry', '[[i]]\n:x: 1\n<BLANK>:y: 2\n.T {x}\n<BLANK>word {x} {y}'],
    ['below comments', '// one\n:x: 1\n<BLANK>////\ntwo\n////\n<BLANK>{x}'], ['at the end', ':x: 1\n\n{x}\n\n:x: 2\n<BLANK>'], ['above a title', ':x: 1\n<BLANK>== T {x}\n<BLANK>word'],
    ['in a list', '* a\n<BLANK>* b\n<BLANK>:x: 1\n\n{x}'], ['in a cell', '|===\na|:x: 1\n<BLANK>{x}\n|===\n\n{x}'], ['in an example', '====\n:x: 1\n<BLANK>{x}\n<BLANK>====\n\n{x}'],
    ['around a condition', ':x: 1\n<BLANK>ifdef::q[]\n<BLANK>:x: 2\n<BLANK>endif::[]\n<BLANK>{x}'],
  ])('changes nothing: %s', (_, text) => {
    const [short, long] = [2, 70].map((count) => `word\n\n${text.replaceAll('<BLANK>', '\n'.repeat(count))}`);
    expect(usesOf(long)).toEqual(usesOf(short));
    expect(shownOf(long)).toEqual(shownOf(short));
  });
});
