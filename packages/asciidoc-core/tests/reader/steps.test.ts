import { createHash } from 'node:crypto';
import { DocumentReadings, KeptSections, readStructure } from '../../src/reader';
import { DocumentText } from '../../src/reader/document-text';
import { ReadingRun } from '../../src/reader/reading-run';
import { nothingSpent } from '../../src/reader/spent';
import { inOneGo, LINES_IN_STEP, Pace } from '../../src/reader/steps';
import { workInSteps } from './pauses';
import { deadLinksOf, MAIN, namedIn, optionsFor, type Surroundings } from './reading';

const COUNT = 30_000;

const repeated = (line: string): string => `${line}\n`.repeat(COUNT);

const runOf = (text: string, surroundings?: Surroundings): ReadingRun => new ReadingRun(new DocumentText(MAIN, text, false), optionsFor(surroundings), { mark: null, ahead: null, spent: nothingSpent(), pace: new Pace(), look: () => {} });

/** Stands for all of a value in a few characters: to compare very long ones item by item takes a test too long. */
const digestOf = (value: unknown): string => createHash('sha256').update(JSON.stringify(value, (_, one: unknown) => (one instanceof Map || one instanceof Set ? [...one] : one))).digest('hex');

describe('a pause in a long reading', () => {
  it.each<[string, string, Surroundings?]>([
    ['paragraphs', repeated('word\n')], ['one paragraph', repeated('word')], ['one listing', `----\n${repeated('code')}----`], ['a block that is never closed', `====\n${repeated('word\n')}`],
    ['one table', `|===\n${repeated('|a |b')}|===`], ['a table with a line for each cell', `[cols=2*]\n|===\n${repeated('|a')}|===`], ['a table with columns of AsciiDoc', `[cols=2*a]\n|===\n${repeated('|a |b')}|===`], ['a table of values', `,===\n${repeated('a,b')},===`],
    ['one list', repeated('* a')], ['one item', `* a\n${repeated('word')}`], ['terms', repeated('a:: b')], ['blank lines', `a\n${repeated('')}b`],
    ['what a condition leaves out', `a\n\nifdef::x[]\n${repeated('word')}endif::[]`], ['includes that find nothing', repeated('include::gone.adoc[]\n'), { files: {} }], ['includes', repeated('include::a.adoc[]\n'), { files: { 'a.adoc': 'word\n' } }], ['one included file', 'include::a.adoc[]', { files: { 'a.adoc': `----\n${repeated('word')}----` } }],
  ])('comes after some thousand lines, also within %s', (_, text, surroundings = {}) => {
    const run = runOf(text, surroundings);
    const work = workInSteps(run.read());
    expect(run.source.linesTaken).toBeGreaterThanOrEqual(COUNT);
    expect(work.length).toBeGreaterThan(COUNT / LINES_IN_STEP / 3);
    // Blank lines that includes bring are counted by themselves as well.
    expect(Math.max(...work)).toBeLessThanOrEqual(2 * LINES_IN_STEP + 100);
  });

  it.each([
    ['a paragraph', repeated('word')], ['an admonition', `NOTE: ${repeated('word')}`], ['a quotation', `"${repeated('word')}word"\n-- me`], ['a quotation as in Markdown', `> ${repeated('word')}`], ['a verse', `[verse]\n${repeated('word')}`], ['a listing with markup', `[subs=normal]\n----\n${repeated('word')}----`],
    ['the text of an item', `* a\n${repeated('word')}`], ['the text below a term', `a::\n${repeated('word')}`], ['the text of an item in a cell', `|===\na|* a\n${repeated('word')}|===`],
    ['a paragraph with attributes', `:x: y\n\n${repeated('{x} [{x}]*b* pass:a[{x}]')}`], ['a listing with attributes', `[subs=attributes]\n----\n${repeated('{x}')}----`], ['the text of an item with attributes', `* a\n${repeated('{x}')}`], ['a cell with attributes', `|===\n|a\n${repeated('{x}')}|===`],
  ])('comes as well while what stands in %s is noted', (_, text) => {
    const run = runOf(text);
    const work = workInSteps(run.read());
    // Its lines are taken, and gone through twice at least.
    expect(work.reduce((sum, one) => sum + one, 0)).toBeGreaterThanOrEqual(3 * COUNT);
    expect(Math.max(...work)).toBeLessThanOrEqual(2 * LINES_IN_STEP + 100);
  });

  it.each<[string, string]>([
    ['one text', repeated('{x} image:a.png[]')], ['many texts', repeated('{x} image:a.png[]\n')], ['entries', repeated(':x: {y}\n\na\n')], ['lines no render shows', `a\n\nifdef::x[]\nifndef::x[]\n${repeated('{x} image:a.png[]')}endif::[]\nendif::[]`],
  ])('comes as well while the uses in %s are found', (_, text) => {
    const readings = new DocumentReadings(text, optionsFor());
    const work = workInSteps(readings.usesInEverySettingInSteps());
    expect(work.length).toBeGreaterThan(COUNT / LINES_IN_STEP / 3);
    expect(Math.max(...work)).toBeLessThanOrEqual(2 * LINES_IN_STEP + 100);
    expect(inOneGo(readings.usesInEverySettingInSteps()).get(MAIN)?.length).toBeGreaterThanOrEqual(2 * COUNT);
  });

  it.each<[string, string, Surroundings?]>([
    ['a table', `|===\n${repeated('|a |b')}|===\n\n== Below`], ['a paragraph', `${repeated('word')}\n== Below`], ['a listing', `----\n${repeated('== code')}----\n\n== Below`], ['a list', `${repeated('* a')}\n== Below`], ['a text with attributes', `* {x}\n${repeated('{x} image:a.png[]')}\n${repeated('{x} {counter:n}')}`], ['an item', `* a\n${repeated('word <<x>>')}\n== Below`],
    ['includes', `${repeated('include::a.adoc[]\n')}\n== Below`, { files: { 'a.adoc': 'word\n\n[[a]]' } }],
  ])('changes nothing in %s', (_, text, surroundings = {}) => {
    const options = optionsFor(surroundings);
    const { answers, ...reading } = inOneGo(new DocumentReadings(text, options).readInSteps(new Map(), true));
    expect(answers.size).toBe(0);
    expect(digestOf(reading)).toBe(digestOf(readStructure(text, options)));
    expect(inOneGo(new KeptSections().readInSteps(text, options))).toEqual(new KeptSections().read(text, options));
  });
});

describe('readings in steps', () => {
  const regions = Array.from({ length: 40 }, (_, index) => `ifdef::x${index % 7}[]\n:a: ${index}\n\n== In ${index}\n\n<<_below_${index}>> <<gone>>\nendif::[]\n\n${'word {a}\n\n'.repeat(150)}`).join('');
  // One of them is so long that a reading pauses within it.
  const text = `ifdef::x3[]\n${'== Long\n\nword\n\n'.repeat(3000)}endif::[]\n\n${regions}\n== Below 39`;
  const isWritten = namedIn([text]);
  const isNamed = (target: string): boolean => isWritten(target) || target === '_below_3';
  const seen = (readings: DocumentReadings): unknown => [readings.own(MAIN).readings.map(({ lines, reading, headings }) => [[...lines], [...reading.answers], headings.map(({ names }) => names)]), deadLinksOf(readings, MAIN, isNamed)];
  const expected = seen(new DocumentReadings(text, optionsFor()));

  it('pause after some thousand lines all the same where each of them is short', () => {
    const text = Array.from({ length: 3000 }, (_, index) => `ifdef::x${index % 40}[]\n== Same\n\n<<gone>>\nendif::[]\n\nword\n\n`).join('');
    const readings = new DocumentReadings(text, optionsFor());
    readings.read(new Map(), true);
    for (const work of [workInSteps(readings.ownInSteps(MAIN)), workInSteps(new KeptSections().readInSteps(text, optionsFor()))]) {
      expect(work.reduce((sum, one) => sum + one, 0)).toBeGreaterThan(5 * LINES_IN_STEP);
      expect(Math.max(...work)).toBeLessThanOrEqual(LINES_IN_STEP + 200);
      // To say what a reading has takes time as well, without a line that is read.
      expect(work.length).toBeGreaterThan(40);
    }
  });

  it('find the same when two are taken in turns', () => {
    const readings = new DocumentReadings(text, optionsFor());
    const both = [readings.deadLinksInSteps(MAIN, isNamed), readings.ownInSteps(MAIN), readings.deadLinksInSteps(MAIN, isNamed)];
    const open = new Set(both);
    let turns = 0;
    while (open.size > 0) {
      turns++;
      for (const one of open) if (one.next().done === true) open.delete(one);
    }
    expect(turns).toBeGreaterThan(5);
    expect(seen(readings)).toEqual(expected);
  });

  it.each([1, 2, 3, 5, 8, 13])('find the same after one that nobody has taken to its end (%i)', (count) => {
    const readings = new DocumentReadings(text, optionsFor());
    const steps = readings.deadLinksInSteps(MAIN, isNamed);
    for (let step = 0; step < count; step++) steps.next();
    expect(seen(readings)).toEqual(expected);
    // Whoever comes back to it later does no harm.
    inOneGo(steps);
    expect(seen(readings)).toEqual(expected);
  });
});
