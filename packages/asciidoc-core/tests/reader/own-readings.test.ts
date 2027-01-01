import { DocumentReadings, readStructure, type ConditionAnswers, type DocumentStructure } from '../../src/reader';
import type { OwnReading } from '../../src/reader/own-readings';
import { MAX_INCLUDE_EXPANSIONS } from '../../src/reader/include-selection';
import { namesOfHeadings, type NamedHeading } from '../../src/reader/heading-names';
import { DocumentText } from '../../src/reader/document-text';
import { readPiecesInSteps } from '../../src/reader/pieces';
import { DocumentTrack } from '../../src/reader/document-track';
import { asLeftOut } from '../../src/reader/placed-regions';
import { inOneGo, LINES_IN_STEP } from '../../src/reader/steps';
import { Looks } from './looks';
import { workInSteps } from './pauses';
import { BOOK, diceFor, randomBook, type Dice } from './random-books';
import { deadLinksOf, MAIN, optionsFor, read, type Surroundings } from './reading';
import { workOf } from './work';

const ownOf = (text: string, surroundings: Surroundings = {}, file = MAIN): readonly OwnReading[] => new DocumentReadings(text, optionsFor(surroundings)).own(file).readings;

/** An include within two conditions. */
const both = (inner: string): string => `ifdef::pdf[]\nifdef::draft[]\n${inner}\nendif::[]\nendif::[]`;

/** What is told to the readings that have a title of the file. */
const readingsWithTitle = (text: string, files: Record<string, string>): unknown => ownOf(text, { files }, 'c.adoc').filter(({ headings }) => headings.length > 0).map(({ reading }) => Object.fromEntries(reading.answers));

/** What is told to the reading of the line that a text stands in; undefined where no reading has it. */
function settingOf(text: string, part: string, surroundings?: Surroundings): Record<string, boolean | string> | undefined {
  const line = text.split('\n').findIndex((one) => one.includes(part)) + 1;
  const own = ownOf(text, surroundings).find(({ lines }) => lines.has(line));
  return own && Object.fromEntries(own.reading.answers);
}

const titlesIn = ({ reading }: OwnReading, file: string): string[] => reading.events.flatMap((event) => (event.type === 'heading' && event.place.file === file ? [event.title] : []));

/** A document in which some conditions stand around a line, the first of them outermost. */
const inside = (...conditions: readonly string[]): string => [...conditions, 'HERE', ...conditions.map(() => 'endif::[]')].join('\n');

describe('the reading a line is judged by', () => {
  it('is that of the document where the document shows the line', () => {
    const [own, ...others] = ownOf('a\n\nifdef::x[]\nb\nendif::[]');
    expect([...own.lines]).toEqual([1, 2, 3, 5]);
    expect(others.map(({ lines }) => [...lines])).toEqual([[4]]);
  });

  it.each([
    [['ifdef::x[]'], {}, { x: true }], [['ifdef::x,y[]'], {}, { x: true }], [['ifdef::x+y[]'], {}, { x: true, y: true }], [['ifdef::x+y[]'], { x: '' }, { y: true }],
    [['ifndef::x[]'], { x: '' }, { x: false }], [['ifndef::x,y[]'], { x: '', y: '' }, { x: false, y: false }], [['ifndef::x,y[]'], { y: '' }, { y: false }], [['ifndef::x+y[]'], { x: '', y: '' }, { x: false }],
    [['ifeval::["{x}" == "v"]'], {}, { x: 'v' }], [['ifeval::["v" == "{x}"]'], {}, { x: 'v' }], [['ifeval::["{x}" == ""]'], { x: '1' }, { x: true }], [['ifeval::["{x}" == "a{y}"]'], { y: 'b' }, { x: 'ab' }],
    [['ifeval::["{x}" > "3"]'], {}, { '"{x}" > "3"': true }], [['ifeval::["{x}{y}" == "3"]'], {}, { '"{x}{y}" == "3"': true }], [['ifeval::[1 == 2]'], {}, { '1 == 2': true }],
    [['ifeval::[{x} == {y}]'], { x: '1' }, { x: true }], [['ifeval::["{x}" == "a{x}"]'], {}, { '"{x}" == "a{x}"': true }],
  ])('has what %j needs, where %j is set', (conditions, attributes, expected) => {
    expect(settingOf(inside(...conditions), 'HERE', { attributes })).toEqual(expected);
  });

  it.each([
    ['needs both', ['ifdef::x[]', 'ifdef::y[]'], { x: true, y: true }], ['takes the next name where the first one is ruled out', ['ifdef::web,print[]', 'ifndef::web[]'], { print: true }],
    ['takes away the next one where the first one is needed', ['ifndef::x+y[]', 'ifdef::x[]'], { y: false }], ['has the value that is asked for', ['ifdef::x[]', 'ifeval::["{x}" == "v"]'], { x: 'v' }],
    ['keeps a value that is enough', ['ifeval::["{x}" == "v"]', 'ifdef::x,z[]'], { x: 'v' }],
  ])('%s in a condition within another one', (_, conditions, expected) => {
    expect(settingOf(inside(...conditions), 'HERE', { attributes: conditions[0] === 'ifndef::x+y[]' ? { x: '', y: '' } : {} })).toEqual(expected);
  });

  it.each([
    [['ifdef::x[]', 'ifndef::x[]']], [['ifeval::["{x}" == "de"]', 'ifeval::["{x}" == "en"]']], [['ifndef::x[]', 'ifeval::["{x}" == "v"]']], [['ifeval::["{x}" == "v"]', 'ifeval::["{x}" == ""]']],
  ])('is none where no setting shows the line: %j', (conditions) => {
    expect(settingOf(inside(...conditions), 'HERE')).toBeUndefined();
  });

  it('sets an attribute to the value it is compared with, for the texts and includes there', () => {
    const own = ownOf('ifeval::["{x}" == "pro"]\ninclude::{x}.adoc[]\n\n== Part {x}\nendif::[]\n\nifdef::x[]\n== Is{x}\nendif::[]', { files: { 'pro.adoc': '== In pro' } });
    expect(own.map((one) => [Object.fromEntries(one.reading.answers), titlesIn(one, 'pro.adoc')])).toEqual([[{}, []], [{ x: 'pro' }, ['In pro']], [{ x: true }, []]]);
    expect(own[2].reading.shownAttributes.get('x')).toBe('');
  });

  it('is told apart by the value, also where that says what is true', () => {
    expect(settingOf(`${inside('ifeval::["{x}" == "true"]')}\nifdef::x[]\nTHERE\nendif::[]`, 'THERE')).toEqual({ x: true });
  });

  it('is one that includes the file, where the document leaves its include out', () => {
    const files = { 'a.adoc': '== A\n\nifdef::y[]\n== Y\nendif::[]' };
    const settings = (text: string): unknown[] => ownOf(text, { files }, 'a.adoc').map(({ reading, lines }) => [Object.fromEntries(reading.answers), [...lines]]);
    expect(settings('ifdef::z[]\ntext\nendif::[]\nifdef::x[]\ninclude::a.adoc[]\nendif::[]\nifdef::w[]\ninclude::a.adoc[]\nendif::[]')).toEqual([[{ x: true }, [1, 2, 3, 5]], [{ x: true, y: true }, [4]]]);
    expect(settings('ifdef::z[]\nifdef::x[]\ninclude::a.adoc[]\nendif::[]\nendif::[]')).toEqual([[{ x: true, z: true }, [1, 2, 3, 5]], [{ x: true, y: true, z: true }, [4]]]);
    expect(settings('ifdef::z[]\n:name: a\nendif::[]\n\nifdef::x[]\ninclude::{name}.adoc[]\nendif::[]')).toEqual([[{ x: true, z: true }, [1, 2, 3, 5]], [{ x: true, y: true, z: true }, [4]]]);
    expect(settings('ifdef::x[]\ntext\nendif::[]')).toEqual([]);
  });

  it('is looked for further on where one that has the line leaves the file out', () => {
    const text = 'ifndef::x[]\ninclude::a.adoc[]\nendif::[]\nifdef::y[]\ninclude::a.adoc[]\nendif::[]';
    const own = ownOf(text, { files: { 'a.adoc': 'a\nifdef::x[]\nb\nendif::[]' } }, 'a.adoc');
    expect(own.map(({ reading, lines }) => [Object.fromEntries(reading.answers), [...lines]])).toEqual([[{}, [1, 2, 4]], [{ x: true, y: true }, [3]]]);
  });

  it('is looked for behind other conditions that include the file, where the first one rules it out', () => {
    const text = 'ifdef::web[]\ninclude::a.adoc[]\nendif::[]\n\nifdef::print[]\ninclude::a.adoc[]\nendif::[]';
    const own = ownOf(text, { files: { 'a.adoc': 'a\nifndef::web[]\nb\nendif::[]' } }, 'a.adoc');
    expect(own.map(({ reading, lines }) => [Object.fromEntries(reading.answers), [...lines]])).toEqual([[{ web: true }, [1, 2, 4]], [{ print: true }, [3]]]);
  });

  it('is one that sets the attribute, where telling it to the condition shuts the line out', () => {
    expect(settingOf('ifndef::a[]\nifdef::b[]\n:a:\nendif::[]\nifdef::a[]\nHERE\nendif::[]\nendif::[]', 'HERE')).toEqual({ b: true });
  });

  it('shows the end of a condition within one that is left out', () => {
    expect(settingOf('ifdef::x[]\nifdef::y[]\na\nendif::y[]\n\nb\nendif::x[]', 'endif::y[]')).toEqual({ x: true });
  });

  it('goes on where the document has read a line ahead, wherever a piece of it ends', () => {
    for (let count = 50; count < 75; count++) {
      const text = `= T\n\nendif::[]\n${'ifdef::q[x]\n'.repeat(count)}endif::[]\nifdef::a[== Last]`;
      const own = ownOf(text).find(({ lines }) => lines.has(count + 5));
      expect(own?.headings.map(({ heading }) => heading.title)).toEqual(['Last']);
    }
  });

  it('gets the lines of the document in one go where the reader has taken them ahead, and not the blank ones first', () => {
    // The first section of a man page is read once to look for the names, and its lines are noted in a later piece.
    const words = 'word\n'.repeat(40);
    const text = `= cmd(1)\n:doctype: manpage\n\n== One\n\nifdef::x[]\n${words}\n${words}endif::[]`;
    const [, inCondition] = ownOf(text);
    expect([...inCondition.lines]).toEqual(Array.from({ length: 81 }, (_, index) => index + 7));
  });

  it('starts from what conditions are told anyway', () => {
    expect(settingOf(inside('ifdef::x+y[]'), 'HERE', { answers: { x: true } })).toEqual({ x: true, y: true });
  });

  it('is given up after some hundred that show nothing new, but not for the lines that were found', () => {
    const names = Array.from({ length: 10 }, (_, index) => `a${index}`);
    // Whatever is set opens one more condition and closes the last one, so that nothing ever shows the line.
    const conditions = names.flatMap((name, index) => [`ifdef::${name},b${index}[]`]);
    const text = `ifdef::x[]\nFOUND\nendif::[]\n${inside(...conditions, `ifndef::${names[0]},b0[]`)}\n${Array.from({ length: 80 }, (_, index) => `ifdef::c${index}[]\nendif::[]\n`).join('')}${inside('ifdef::y[]', 'ifdef::z[]').replace('HERE', 'BELOW')}`;
    const readings = new DocumentReadings(text, optionsFor());
    const { readings: own, isExact } = readings.own(MAIN);
    expect(isExact).toBe(false);
    expect(own.some(({ lines }) => lines.has(2))).toBe(true);
    expect(own.some(({ lines }) => lines.has(text.split('\n').indexOf('BELOW') + 1))).toBe(true);
    expect(own.some(({ lines }) => lines.has(text.split('\n').indexOf('HERE') + 1))).toBe(false);
    expect(readings.linesRead).toBeLessThan(400 * text.split('\n').length);
  });
});

const linesBy = (text: string, files: Readonly<Record<string, string>>, file = MAIN): unknown[] => ownOf(text, { files }, file).map(({ reading, lines }) => [Object.fromEntries(reading.answers), [...lines]]);

describe('a file whose lines come up in several places', () => {
  it('has the lines of each place told apart, where one leaves out more than the other', () => {
    const text = 'ifdef::y[]\ninclude::c.adoc[]\nA\nendif::[]\ninclude::c.adoc[]\nB';
    expect(settingOf(text, 'A', { files: { 'c.adoc': 'ifdef::x[]' } })).toEqual({ x: true, y: true });
    expect(settingOf(text, 'B', { files: { 'c.adoc': 'ifdef::x[]' } })).toEqual({ x: true });
  });

  it('has them told apart also below more conditions than can be tried one with the other', () => {
    const others = Array.from({ length: 80 }, (_, index) => `ifdef::q${index}[]\nword\nendif::[]\n`).join('');
    const text = `${others}ifdef::y[]\ninclude::c.adoc[]\nA\nendif::[]\ninclude::c.adoc[]\nB`;
    expect(settingOf(text, 'A', { files: { 'c.adoc': 'ifdef::x[]' } })).toEqual({ x: true, y: true });
  });

  it('is found where a hundred conditions above do not include it', () => {
    const others = Array.from({ length: 100 }, (_, index) => `ifdef::q${index}[]\nword\nendif::[]\n`).join('');
    expect(linesBy(`${others}ifdef::x[]\ninclude::c.adoc[]\nendif::[]`, { 'c.adoc': 'one\ntwo' }, 'c.adoc')).toEqual([[{ x: true }, [1, 2]]]);
  });

  it('has a region of its own where an attribute that is set in between makes another way the first', () => {
    expect(settingOf('ifndef::b,c[]\n:a: 1\nendif::[]\n\ntext\n\nifdef::a+b[]\nHERE\nendif::[]', 'HERE')).toEqual({ a: true, b: true });
  });

  it('has all its lines, also those that only a second condition at another place shows', () => {
    const files = { 'a.adoc': 'one\nifdef::p[]\ntwo\nendif::[]\nifndef::p[]\nthree\nendif::[]' };
    expect(linesBy('ifdef::x[]\ninclude::a.adoc[]\nendif::[]\n\nifdef::p[]\ninclude::a.adoc[]\nendif::[]', files, 'a.adoc')).toEqual([[{ x: true }, [1, 2, 4, 5, 6, 7]], [{ p: true, x: true }, [3]]]);
  });
});

const regions = (count: number, regionOf: (index: number) => string): string => Array.from({ length: count }, (_, index) => regionOf(index)).join('');

/** By line, the names of the titles that a reading of its own gives to a file, and those a reading of all of it gives. */
function namesOfTitles(text: string, surroundings: Surroundings): { readonly own: unknown; readonly fresh: unknown } {
  const own = ownOf(text, surroundings).find(({ reading }) => reading.answers.get('x') === true);
  const fresh = namesOfHeadings(read(text, { ...surroundings, attributes: { x: '' } }));
  const named = (headings: readonly NamedHeading[] = []): unknown => headings.flatMap(({ heading: { place }, names }) => (own?.lines.has(place.line) && place.file === MAIN && !place.repeat ? [[place.line, names]] : []));
  return { own: named(own?.headings), fresh: named(fresh) };
}

const PART = 'include::c.adoc[tag=a]';

const whole = (condition: string): string => `${condition}\ninclude::c.adoc[]\nendif::[]\n`;

describe('a title that a condition holds on its line', () => {
  it.each(['', '\n\n', 'word\n\n'.repeat(100)])('is found where nothing but conditions stands below it (%#)', (above) => {
    const line = above.split('\n').length;
    const own = ownOf(`${above}ifdef::x[== In]\nifndef::x[== Out]\n`);
    expect(own.map(({ headings }) => headings.map(({ heading }) => [heading.title, heading.place.line]))).toEqual([[['Out', line + 1]], [['In', line]]]);
  });
});

describe('a condition in a file that is included again', () => {
  it('is met with its own answer alone where another place shows what stands in it', () => {
    const files = { 'a.adoc': 'ifdef::x[]\nifeval::["{p}" == "b"]\nHERE\nendif::[]\nendif::[]' };
    expect(linesBy(`:p: a\n\ninclude::a.adoc[]\n\n${'word\n\n'.repeat(100)}:p: b\n\ninclude::a.adoc[]`, files, 'a.adoc')).toEqual([[{}, [1, 5]], [{ x: true }, [2, 4, 3]]]);
  });
});

describe('a file of which the document has an excerpt', () => {
  const files = { 'c.adoc': '// tag::a[]\n== In\n// end::a[]\n\n== Out\n\n<<nowhere>>' };

  it.each([
    ['one condition or the other', `${whole('ifdef::full[]')}ifndef::full[]\n${PART}\nendif::[]`], ['no condition for the excerpt', `${PART}\n\n${whole('ifdef::full[]')}`],
    ['some lines', `include::c.adoc[lines=1..4]\n\n${whole('ifdef::full[]')}`],
  ])('has the lines that only the whole file brings, with %s', (_, text) => {
    const readings = new DocumentReadings(text, optionsFor({ files }));
    const { readings: own, isExact } = readings.own('c.adoc');
    expect([isExact, own.map((one) => [Object.fromEntries(one.reading.answers), one.headings.map(({ heading }) => heading.title)])]).toEqual([true, [[{}, ['In']], [{ full: true }, ['Out']]]]);
    expect(deadLinksOf(readings, 'c.adoc', () => false).links.map(({ target }) => target)).toEqual(['nowhere']);
  });

  it('has them where an excerpt comes first that only a condition brings', () => {
    const text = `ifdef::x[]\n${PART}\nendif::[]\n\n${whole('ifdef::y[]')}`;
    expect(linesBy(text, files, 'c.adoc')).toEqual([[{ x: true }, [2, 4, 6]], [{ y: true }, [1, 3, 5, 7]]]);
  });

  it('has none for a line that every excerpt leaves out', () => {
    const { readings: own, isExact } = new DocumentReadings(`${PART}\n\nifdef::x[]\nword\nendif::[]`, optionsFor({ files })).own('c.adoc');
    expect([isExact, own.map(({ lines }) => [...lines])]).toEqual([true, [[2, 4, 6]]]);
  });

  it.each([[50, true, 2], [80, false, 1]])('says whether that is certain where the whole file comes behind %i other conditions', (count, isCertain, readings) => {
    const text = `${PART}\n\n${Array.from({ length: count }, (_, index) => `ifdef::x${index}[]\nword\nendif::[]\n\n`).join('')}${whole('ifdef::full[]')}`;
    const { readings: own, isExact } = new DocumentReadings(text, optionsFor({ files })).own('c.adoc');
    expect([isExact, own.length]).toEqual([isCertain, readings]);
  });

  it.each([[100, true, 1], [300, false, 1]])('says whether that is certain where only a condition behind %i others brings the file', (count, isCertain, readings) => {
    const text = `${Array.from({ length: count }, (_, index) => `ifdef::x${index}[]\nword\nendif::[]\n\n`).join('')}${whole('ifdef::full[]')}`;
    const { readings: own, isExact } = new DocumentReadings(text, optionsFor({ files })).own('c.adoc');
    expect([isExact, own.length]).toEqual([isCertain, readings]);
  });

  it('has no line behind the excerpt in a reading of a condition below it', () => {
    const text = `${'word\n\n'.repeat(31)}include::d.adoc[lines=1..3]\nifdef::x[]\n\nifndef::y[]\nendif::[]`;
    const own = ownOf(text, { files: { 'd.adoc': 'word\n\nword\n\n== D\n\nword' } }, 'd.adoc');
    expect(own.map(({ reading, lines }) => [Object.fromEntries(reading.answers), [...lines].filter((line) => line % 2 === 1)])).toEqual([[{}, [1, 3]]]);
  });

  it('is asked for no line of the front matter', () => {
    const text = `---\ntitle: a\n---\n${Array.from({ length: 80 }, (_, index) => `ifdef::x${index}[]\nword\nendif::[]\n`).join('')}`;
    const { readings: own, isExact } = new DocumentReadings(text, optionsFor({ attributes: { 'skip-front-matter': '' } })).own(MAIN);
    expect([isExact, own.length, [...own[0].lines].slice(0, 4)]).toEqual([true, 81, [1, 2, 3, 4]]);
  });
});

describe('a file that a listing shows', () => {
  const files = { 'c.adoc': '== C\n\nifdef::x[]\n== With x\nendif::[]' };
  const listing = '----\ninclude::c.adoc[]\n----';

  it.each([
    ['the document includes it further down', `${listing}\n\ninclude::c.adoc[]`, [[{}, ['C']], [{ x: true }, ['With x']]]], ['it is included further up', `include::c.adoc[]\n\n${listing}`, [[{}, ['C']], [{ x: true }, ['With x']]]],
    ['nothing else includes it', listing, [[{}, []], [{ x: true }, []]]],
    ['the same condition includes it further down', `ifdef::y[]\n${listing}\nendif::[]\n\n${'word\n\n'.repeat(100)}ifdef::y[]\ninclude::c.adoc[]\nendif::[]`, [[{ y: true }, ['C']], [{ y: true, x: true }, ['With x']]]],
    ['another condition includes it', `ifdef::y[]\n${listing}\nendif::[]\n\nifdef::z[]\ninclude::c.adoc[]\nendif::[]`, [[{ z: true }, ['C']], [{ z: true, x: true }, ['With x']]]],
    ['a condition includes it, and then for no title', `ifdef::y[]\n${listing}\nendif::[]`, [[{ y: true }, []], [{ y: true, x: true }, []]]],
  ])('has its titles only where %s', (_, text, expected) => {
    expect(ownOf(text, { files }, 'c.adoc').map(({ reading, headings }) => [Object.fromEntries(reading.answers), headings.map(({ heading }) => heading.title)])).toEqual(expected);
  });
});

describe('a file whose first place shows a line only as text', () => {
  const far = `\n\n${'word\n\n'.repeat(100)}`;
  const quote = '____\ninclude::c.adoc[]\n____';
  const chapter = 'word\n\nifdef::x[]\n== With x\n\nUnderlined\n----------\nendif::[]\n';
  const titles = ['With x', 'Underlined'];

  it.each([
    ['the document has a title at', `${quote}${far}include::c.adoc[]`, { x: true }], ['a title comes first', `include::c.adoc[]${far}${quote}`, { x: true }],
    ['the condition itself brings', `${quote}${far}ifdef::x[]\ninclude::c.adoc[]\nendif::[]`, { x: true }],
    ['the condition of both brings', `ifdef::y[]\n${quote}\nendif::[]${far}ifdef::y[]\ninclude::c.adoc[]\nendif::[]`, { y: true, x: true }],
    ['the condition gives its name', `:name: d\n\n${quote}${far}ifdef::x[]\n:name: c\nendif::[]\n\ninclude::{name}.adoc[]`, { x: true }],
    ['stands behind a listing', `----\ninclude::c.adoc[]\n----${far}ifdef::x[]\ninclude::c.adoc[]\nendif::[]`, { x: true }],
  ])('has its title at a place that %s', (_, text, setting) => {
    const own = ownOf(text, { files: { 'c.adoc': chapter } }, 'c.adoc').find(({ lines }) => lines.has(4));
    expect([Object.fromEntries(own?.reading.answers ?? []), own?.headings.map(({ heading }) => heading.title)]).toEqual([setting, titles]);
  });

  it('is looked for only where the file can come again', () => {
    const files = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`${index}.adoc`, `== A\n\n${'word\n\n'.repeat(20)}ifdef::x${index}[]\n:v: ${index}\n\n----\n# comment\n----\nendif::[]\n`]));
    const text = Object.keys(files).map((file) => `include::${file}[]\n\n`).join('');
    const readings = new DocumentReadings(text, optionsFor({ files }));
    for (const file of Object.keys(files)) expect(readings.own(file).isExact).toBe(true);
    expect(readings.linesRead).toBeLessThan(3 * 50 * 50);
  });

  const script = `word\n\n${'word\n\n'.repeat(20)}# comment\n`;
  const others = { 'c.adoc': script, 'd.adoc': 'word\n\ninclude::e.adoc[]', 'e.adoc': 'word\n\ninclude::f.adoc[]\n\ninclude::none.adoc[]' };
  const readFor = (last: string): number => {
    const text = `${quote}${far}ifdef::y[]\n:v: 1\n\ninclude::d.adoc[]\nendif::[]\n\n${'word {v}\n\n'.repeat(1000)}`;
    const readings = new DocumentReadings(text, optionsFor({ files: { ...others, 'f.adoc': last } }));
    readings.read(new Map(), true);
    const before = readings.linesRead;
    readings.own('c.adoc');
    return readings.linesRead - before;
  };

  it('is looked for no further where the files a condition brings do not include it', () => {
    expect(readFor('word')).toBeLessThan(300);
    expect(readFor('include::d.adoc[]')).toBeLessThan(300);
  });

  it.each(['include::c.adoc[]', 'include::{name}.adoc[]'])('is looked for where one of those files has %s', (last) => {
    expect(readFor(`____\n${last}\n____`)).toBeGreaterThan(1000);
  });

  it.each([['# comment', '----\n# comment\n----'], ['a list of attributes above an example', '[TIP]\n====\nA longer text\n====']])('is not looked for again where its own file makes it what it is: %s', (_, own) => {
    const files = { 'c.adoc': `${own}\n`, 'd.adoc': '____\ninclude::c.adoc[]\n____' };
    const readings = new DocumentReadings(`include::c.adoc[]${far}ifdef::y[]\ninclude::d.adoc[]\nendif::[]\n\n${'word\n\n'.repeat(1000)}`, optionsFor({ files }));
    readings.read(new Map(), true);
    const before = readings.linesRead;
    expect(readings.own('c.adoc').readings).toHaveLength(1);
    expect(readings.linesRead).toBe(before);
  });

  it('has its title where a file includes it that the document has as well', () => {
    const text = `${quote}${far}----\ninclude::d.adoc[]\n----${far}ifdef::y[]\ninclude::d.adoc[]\nendif::[]`;
    const own = ownOf(text, { files: { 'c.adoc': '== C', 'd.adoc': 'include::c.adoc[]' } }, 'c.adoc');
    expect(own.map(({ reading, headings }) => [Object.fromEntries(reading.answers), headings.map(({ heading }) => heading.title)])).toEqual([[{}, []], [{ y: true }, ['C']]]);
  });

  it.each([
    ['two conditions around it', both('include::c.adoc[]'), {}], ['one around it and one in the file that includes it', 'ifdef::pdf[]\ninclude::d.adoc[]\nendif::[]', { 'd.adoc': 'word\n\nifdef::draft[]\ninclude::c.adoc[]\nendif::[]' }],
    ['one that gives its name and one around it', 'ifdef::pdf[]\n:name: c\nendif::[]\n\nifdef::draft[]\ninclude::{name}.adoc[]\nendif::[]', {}],
    ['one that includes what gives its name and one around it', 'ifdef::pdf[]\ninclude::d.adoc[]\nendif::[]\n\nifdef::draft[]\ninclude::{Name}.adoc[]\nendif::[]', { 'd.adoc': ':NAME: c' }],
  ])('has its title at the next place, with %s', (_, place, files) => {
    for (const fence of ['----', '____']) for (const between of ['\n\n', far]) {
      expect(readingsWithTitle(`${fence}\ninclude::c.adoc[]\n${fence}${between}${place}`, { 'c.adoc': '== C\n', ...files })).toEqual([{ pdf: true, draft: true }]);
    }
  });

  /** How many lines are read for a file that some conditions can include in a quote, with some lines above an include that names it by an attribute. */
  const readForMixes = (count: number, entry: string): number => {
    const conditions = Array.from({ length: count }, (_, index) => `ifdef::p${index}[]\n${quote}\nendif::[]\n\n`).join('');
    const readings = new DocumentReadings(`:dir: .\n\n${quote}\n\n${conditions}${entry}include::{dir}/d.adoc[]`, optionsFor({ files: { 'c.adoc': '== C\n\nword\n'.repeat(20) } }));
    readings.own('c.adoc');
    return readings.linesRead;
  };

  it('is not looked for in mixes where no condition decides which file an include names', () => {
    expect(readForMixes(8, '') * 3).toBeLessThan(readForMixes(8, 'ifdef::x[]\n:dir: e\nendif::[]\n\n'));
    // Each condition once more with all lines of the file, and no two of them together.
    expect(readForMixes(12, '')).toBeLessThan(2600);
  });

  it('has all its lines looked at together, and not each by itself', () => {
    const lines = 400;
    const looking = jest.spyOn(DocumentTrack.prototype, 'linesOf');
    try {
      ownOf(`${quote}\n\n${Array.from({ length: 10 }, (_, index) => `ifdef::p${index}[]\n${quote}\nendif::[]\n\n`).join('')}`, { files: { 'c.adoc': '\n== C\n'.repeat(lines) } }, 'c.adoc');
      expect(looking.mock.calls.length).toBeLessThan(lines);
    } finally {
      looking.mockRestore();
    }
  });

  it('is looked for with pauses where many conditions could bring it', () => {
    const text = `${quote}\n\n${Array.from({ length: 600 }, (_, index) => `ifdef::p${index}[]\ninclude::{v${index}}.adoc[]\nendif::[]\n\n`).join('')}`;
    const readings = new DocumentReadings(text, optionsFor({ files: { 'c.adoc': '== C\n' } }));
    const work = workInSteps(readings.ownInSteps('c.adoc'));
    // What was read is not all: the conditions are gone through after each reading.
    expect(work.reduce((sum, one) => sum + one, 0) - readings.linesRead).toBeGreaterThan(30_000);
    expect(Math.max(...work)).toBeLessThan(2 * LINES_IN_STEP);
  });

  it.each([['[verse]', [1]], ['[subs=macros]\n[listing]', [1]], ['[subs=attributes]\n[listing]', []]])('has its links in the lines of a block with %s, if that reads them', (style, lines) => {
    const text = `----\ninclude::c.adoc[]\n----\n\n${both(`${style}\n____\ninclude::c.adoc[]\n____`)}`.replaceAll('____', style === '[verse]' ? '____' : '----');
    expect(ownOf(text, { files: { 'c.adoc': 'See <<gone>>' } }, 'c.adoc').slice(1).flatMap((own) => [...own.lines])).toEqual(lines);
  });

  it('is judged once where one of the places in its reading makes it a title', () => {
    const text = `include::c.adoc[]\n\n${quote}\n\nifeval::["{y}" == "1"]\ninclude::c.adoc[leveloffset=+1]\nendif::[]`;
    expect(readingsWithTitle(text, { 'c.adoc': 'ifdef::x[]\n== C\nendif::[]' })).toEqual([{ x: true }]);
  });

  it('has none where every place shows it as text', () => {
    const own = ownOf(`${quote}${far}${quote}`, { files: { 'c.adoc': chapter } }, 'c.adoc');
    expect(own.map(({ reading, headings }) => [Object.fromEntries(reading.answers), headings])).toEqual([[{}, []], [{ x: true }, []]]);
  });

  it.each(['....', '////'])('has its links at the place where they are some, and not between two lines of %s', (fence) => {
    const files = { 'c.adoc': `word\n\n${fence}\n\nmiddle\n\n${fence}\n\nifdef::x[]\nSee <<gone>>\nendif::[]` };
    const text = `${fence}\ninclude::c.adoc[]\n${fence}${far}include::c.adoc[]`;
    expect(deadLinksOf(new DocumentReadings(text, optionsFor({ files })), 'c.adoc', () => false).links.map(({ target }) => target)).toEqual(['gone']);
  });
});

describe('a file that a quote shows, and an include with an attribute that a condition decides about', () => {
  const chapter = '== Chapter\n\nText.\n';
  const quote = '\n\n____\ninclude::c.adoc[]\n____\n';

  it.each<[string, string, Record<string, string>, Record<string, boolean | string>]>([
    ['the attribute itself', ':z: x\n\nifdef::p[]\n:z: c\nendif::[]\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one in its value', ':w: x\n\nifdef::p[]\n:w: c\nendif::[]\n\n:z: {w}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one in the later of its values', ':w: x\n\nifdef::p[]\n:w: c\nendif::[]\n\n:z: {y}\n:z: {w}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one in the value of that', ':v: x\n\nifdef::p[]\n:v: c\nendif::[]\n\n:w: {v}\n\n:z: {w}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one in its value that another value sets', ':w: x\n\nifdef::p[]\n:v: {set:w:c}\nendif::[]\n\n:z: {w}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one in large letters', ':w: x\n\nifdef::p[]\n:W: c\nendif::[]\n\n:Z: {W}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['one with letters of another language', ':größe: x\n\nifdef::p[]\n:größe: c\nendif::[]\n\n:z: {größe}\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['what an included file sets', ':w: x\n\nifdef::p[]\ninclude::set.adoc[]\nendif::[]\n\n:z: {w}\n\ninclude::{z}.adoc[]', { 'set.adoc': ':w: c\n' }, { p: true }],
    ['the value in an included file', ':w: x\n\nifdef::p[]\n:w: c\nendif::[]\n\ninclude::set.adoc[]\n\ninclude::{z}.adoc[]', { 'set.adoc': ':z: {w}\n' }, { p: true }],
    ['the value where it is met', ':z: c\n\nifndef::p[]\n:z: x\nendif::[]\n\ninclude::{z}.adoc[]', {}, { p: true }],
    ['whether an include with an unknown attribute is read', 'ifdef::p[]\n:attribute-missing: drop\nendif::[]\n\ninclude::{unknown}c.adoc[]', {}, { p: true }],
    ['the value of what another condition is met by', ':w: x\n\nifdef::p[]\n:w: 1\nendif::[]\n\nifeval::["{w}" == "1"]\n:z: c\nendif::[]\n\ninclude::{z}.adoc[]', {}, { w: '1' }],
  ])('has its title where a condition decides about %s', (_what, text, files, expected) => {
    expect(readingsWithTitle(text + quote, { 'c.adoc': chapter, 'x.adoc': 'Other.\n', ...files })).toContainEqual(expect.objectContaining(expected));
  });

  it.each([
    ['tags', 'tag={z}', 'none', 'k', '{w}'], ['lines', 'lines={z}', '7', '3', '{w}'], ['lines in the next line of a value', 'lines={z}', '7', '3', '7; \\\n{w}'],
  ])('has the title that only other %s take', (_what, attributes, other, wanted, value) => {
    const text = `:w: ${other}\n\nifdef::p[]\n:w: ${wanted}\nendif::[]\n\n:z: ${value}\n\ninclude::c.adoc[${attributes}]`;
    expect(readingsWithTitle(text + quote, { 'c.adoc': 'Text.\n// tag::k[]\n== Chapter\n// end::k[]\n' })).toEqual([{ p: true }]);
  });

  it('has its title where a file brings it that only the other name brings', () => {
    const files = { 'c.adoc': chapter, 'x.adoc': 'Other.\n', 'part.adoc': 'ifdef::q[]\ninclude::c.adoc[]\nendif::[]\n' };
    expect(readingsWithTitle(`:w: x\n\nifdef::p[]\n:w: part\nendif::[]\n\n:z: {w}\n\ninclude::{z}.adoc[]${quote}`, files)).toEqual([{ p: true, q: true }]);
  });

  it('has its title where it sets the name itself, by a file whose name an attribute gives', () => {
    const files = { 'c.adoc': `ifdef::p[]\ninclude::{s}.adoc[]\nendif::[]\n\n${chapter}`, 'x.adoc': 'Other.\n', 'set.adoc': ':w: c\n' };
    expect(readingsWithTitle(`:w: x\n:s: set${quote}\n:z: {w}\n\ninclude::{z}.adoc[]\n`, files)).toEqual([{ p: true }]);
  });

  it('has the names in the lines of one value looked at once, however many of them include a file', () => {
    const namesAdded = (lines: number): number => {
      const text = `ifdef::p[]\n:z: c\nendif::[]\n\ninclude::{z}.adoc[]\n\n${Array.from({ length: lines }, (_, index) => `w include::{a${index}} +`).join('\n')}`;
      const adding = jest.spyOn(Set.prototype, 'add');
      try {
        expect(readingsWithTitle(text + quote, { 'c.adoc': chapter })).toEqual([{ p: true }]);
        return adding.mock.calls.filter(([value]) => typeof value === 'string' && /^a\d+$/.test(value)).length;
      } finally {
        adding.mockRestore();
      }
    };
    expect(namesAdded(200)).toBeLessThanOrEqual(2 * namesAdded(100));
  });

  it('is looked for no further where the condition sets what no include needs', () => {
    const reads = jest.spyOn(DocumentTrack.prototype, 'canInclude');
    ownOf(`:w: x\n\nifdef::p[]\n:v: c\nendif::[]\n\n:z: {w}\n\ninclude::{z}.adoc[]${quote}`, { files: { 'c.adoc': chapter, 'x.adoc': 'Other.\n' } }, 'c.adoc');
    const answers = reads.mock.results.map(({ value }) => value as unknown);
    reads.mockRestore();
    expect(answers).not.toContain(true);
    expect(answers.length).toBeGreaterThan(0);
  });
});

describe('whether some condition can bring a file', () => {
  it('is said as each condition says it, for invented books', () => {
    const answers = { true: 0, false: 0 };
    for (let index = 0; index < 60; index++) {
      const { files, optionsFor: optionsOf } = randomBook(diceFor(7, index));
      const options = optionsOf(files);
      const read = inOneGo(readPiecesInSteps(new DocumentText(BOOK, files[BOOK], false), options, null, {}));
      const track = new DocumentTrack(read, options);
      const conditions = [...track.regionsLeftOut.all.map(({ region }) => region), ...read.pieces.flatMap(({ found }) => found.readRegions.map((region) => asLeftOut(region)))];
      for (const file of Object.keys(files)) {
        const can = track.canInclude(file);
        expect([index, file, can]).toEqual([index, file, conditions.some((condition) => track.canInclude(file, condition))]);
        answers[`${can}`]++;
      }
    }
    expect(answers.true).toBeGreaterThan(20);
    expect(answers.false).toBeGreaterThan(20);
  });
});

describe('a line that only a mix of settings shows', () => {
  const excerpt = 'include::c.adoc[lines=2..5]';
  const settingsOf = (text: string, files: Record<string, string>, file: string, line: number): unknown =>
    ownOf(text, { files }, file).filter(({ lines }) => lines.has(line)).map(({ reading }) => Object.fromEntries(reading.answers));

  it.each<[string, string, Record<string, string>, string, number, Record<string, boolean | string>]>([
    ['one condition ends in another file', `ifndef::x+x[]\nifdef::x[]\nendif::[]\n${excerpt}\nendif::[]\nifdef::x+y[]\nifdef::z+z[]\nendif::[]\nendif::[]\nifdef::z[]\ninclude::d.adoc[lines=2..5]\nendif::[]`,
      { 'c.adoc': '\nifndef::x,z[]\nifndef::x,z[]', 'd.adoc': '\nifndef::x+y[]\nword' }, 'd.adoc', 3, { x: true, z: true }],
    ['a table that a condition starts hides an entry', `:x: 1\nifdef::z,z[]\n|===\nendif::[]\n${excerpt}\nifndef::y[]\ninclude::d.adoc[]\nifndef::x+x[]\nifdef::y[]\n== A\nendif::[]\nendif::[]\nendif::[]`,
      { 'c.adoc': '\n|===', 'd.adoc': 'ifndef::x+x[]\nifndef::z[]\nendif::[]\nendif::[]\n:y:' }, MAIN, 10, { x: false, z: true }],
    ['another one includes the file between two fences', `ifdef::x[]\n++++\ninclude::c.adoc[]\n++++\nendif::[]\n${excerpt}`, { 'c.adoc': 'word\n\nword' }, 'c.adoc', 1, { x: true }],
    ['one that is met holds the start of another one', `ifndef::z+z[]\n${excerpt}\nendif::[]\nifndef::x,y[]\nword`, { 'c.adoc': '\nifdef::x[]\nifeval::["{x}" == "1"]' }, MAIN, 5, { z: true }],
  ])('has the reading of that mix where %s', (_, text, files, file, line, setting) => {
    expect(settingsOf(text, files, file, line)).toEqual([setting]);
  });

  it.each([['web', false], [':web:', true], [':WEB:', true], [':!web:', true], ['{set:web:1}', true]])('is looked for among many conditions only where a text sets what it asks for (%s)', (entry, isLookedFor) => {
    const others = Array.from({ length: 8 }, (_, index) => `ifdef::x${index}[]\nword\nendif::[]\n\n${'word\n\n'.repeat(40)}`).join('');
    const readings = new DocumentReadings(`${entry}\n\n${others}ifdef::web[]\nifndef::web[]\nnever\nendif::[]\nendif::[]`, optionsFor({}));
    // The mixes of eight conditions are more than are tried.
    expect(readings.own(MAIN).isExact).toBe(!isLookedFor);
    expect(readings.linesRead > 4000).toBe(isLookedFor);
  });

  it('is looked for in each text once, however many names its condition asks for', () => {
    const names = Array.from({ length: 2000 }, (_, index) => `c${index}`).join('+');
    const text = `ifdef::${names}[]\nifndef::c0[]\nnever\nendif::[]\nendif::[]\n\n${'word :x\n'.repeat(500)}`;
    let searched = 0;
    const { indexOf, matchAll } = String.prototype;
    const spies = [
      jest.spyOn(String.prototype, 'indexOf').mockImplementation(function counted(this: string, ...question) {
        if (this.length === text.length && question[0].startsWith(':')) searched++;
        return Reflect.apply(indexOf, this, question);
      }),
      jest.spyOn(String.prototype, 'matchAll').mockImplementation(function counted(this: string, ...question) {
        if (this.length === text.length) searched++;
        return Reflect.apply(matchAll, this, question);
      }),
    ];
    try {
      new DocumentReadings(text, optionsFor({})).own(MAIN);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
    expect(searched).toBeLessThan(5);
  });

  it('is read with pauses where conditions ask for many names', () => {
    const names = Array.from({ length: 5000 }, (_, index) => `c${index}`).join(',');
    const work = workInSteps(new DocumentReadings(`ifdef::${names}[]\nifndef::${names}[]\nx\nendif::[]\nendif::[]`, optionsFor({})).ownInSteps(MAIN));
    expect(work.reduce((sum, one) => sum + one)).toBeGreaterThan(10 * LINES_IN_STEP);
    expect(Math.max(...work)).toBeLessThan(2 * LINES_IN_STEP);
  });
});

describe('a setting with which a document is read as a whole', () => {
  it('is one with which it includes itself', () => {
    const text = `= T\n\n== A\n\n${'word\n\n'.repeat(200)}ifdef::x[]\n== A\n\ninclude::${MAIN}[]\n\n== A\nendif::[]\n\n== B`;
    const { own, fresh } = namesOfTitles(text, { files: { [MAIN]: text } });
    expect(own).toEqual(fresh);
    expect(own).toHaveLength(4);
  });

  it('is one that takes more includes than a document can have', () => {
    const text = `= T\n\n== A\n\nifdef::x[]\n${'include::a.adoc[]\n'.repeat(MAX_INCLUDE_EXPANSIONS + 50)}\n== A\n\ninclude::a.adoc[]\n\n<<_a_3>>\nendif::[]\n\n== A`;
    const surroundings = { files: { 'a.adoc': 'word' } };
    const { own, fresh } = namesOfTitles(text, surroundings);
    expect(own).toEqual(fresh);
    expect(own).toHaveLength(1);
    expect(deadLinksOf(new DocumentReadings(text, optionsFor(surroundings)), MAIN, () => true).links).toEqual([]);
  });

  it('is read no further than behind the file that is asked for', () => {
    const text = `ifdef::x[]\n:a: 1\n\ninclude::c.adoc[]\nendif::[]\n\n${'word {a}\n\n'.repeat(3000)}`;
    const readings = new DocumentReadings(text, optionsFor({ files: { 'c.adoc': '== C\n\nword' } }));
    const { readings: own } = readings.own('c.adoc', { file: 'c.adoc', times: 1 });
    expect(own.map(({ lines, reading }) => [[...lines], Object.fromEntries(reading.answers)])).toEqual([[[1, 2, 3], { x: true }]]);
    expect(own[0].reading.attributes.get('a')).toBe('1');
    expect(readings.linesRead).toBeLessThan(6500);
  });

  it('is read no further than that also where it looks for lines nothing shows', () => {
    const before = `ifdef::x[]\n:a: 1\n\nifndef::x[]\nnever\nendif::[]\nendif::[]\n\n${'word {a}\n\n'.repeat(100)}include::c.adoc[]\n\n`;
    const [few, many] = [1000, 5000].map((count) => {
      const readings = new DocumentReadings(before + 'word {a}\n\n'.repeat(count), optionsFor({ files: { 'c.adoc': '== C\n\nword' } }));
      const { readings: own } = readings.own(MAIN, { file: 'c.adoc', times: 1 });
      expect(own.map(({ lines, reading }) => [lines.has(5), lines.has(4), Object.fromEntries(reading.answers)])).toEqual([[false, false, {}], [false, true, { x: true }]]);
      return readings.linesRead;
    });
    expect(many).toBe(few);
  });

  it('has the numbers of titles that the document has as well', () => {
    const namesWith = (region: string): unknown => {
      const text = `== A\n\n== A\n\n${region}\n\n${'word\n\n'.repeat(100)}== A\n\nifdef::x[]\n== A\nendif::[]\n\n== A`;
      const { own, fresh } = namesOfTitles(text, {});
      expect(own).toEqual(fresh);
      return own;
    };
    expect(namesWith('ifdef::x[]\n== A\nendif::[]')).toEqual([[6, ['_a_3']], [212, ['_a_5']]]);
    expect(namesWith('ifdef::x[]\n== A\nendif::[]\nifndef::x[]\n== A\nendif::[]')).toEqual([[6, ['_a_3']], [215, ['_a_5']]]);
  });
});

/** What the lines of an invented document are. */
const LINES = [
  '== T', '== T', '== U', '[[i]]', ':a:', ':a!:', ':b:', ':b!:', ':c: v', 'ifdef::a[]', 'ifdef::b[]', 'ifndef::a[]', 'ifndef::b[]', 'ifdef::a+b[]', 'ifdef::a,c[]', 'ifndef::b,c[]', 'ifdef::c[== C]',
  'endif::[]', 'endif::[]', 'endif::[]', 'endif::[]', 'include::one.adoc[]', 'include::one.adoc[]', 'include::two.adoc[]', '----', 'word',
] as const;

/** Invents a text in which each condition ends. */
function randomText(dice: Dice, count: number, missing = 'none'): string {
  const written: string[] = [];
  let open = 0;
  for (let step = 0; step < count; step++) {
    const line = dice(3) === 0 ? '' : LINES[dice(LINES.length)];
    if (line.includes(missing) || (line === 'endif::[]' && open === 0)) continue;
    if (line.startsWith('if') && line.endsWith('[]')) open++;
    if (line === 'endif::[]') open--;
    written.push(line);
  }
  return [...written, ...Array.from({ length: open }, () => 'endif::[]')].join('\n');
}

const readWith = (text: string, surroundings: Surroundings, answers: ConditionAnswers): DocumentStructure => readStructure(text, { ...optionsFor(surroundings), answers, answersAreAttributes: true });

const kindAt = (reading: DocumentStructure, file: string, line: number): string => reading.lines.get(file)?.[line - 1] ?? 'skipped';

describe('all lines of a document with conditions, entries and includes', () => {
  const NAMES = ['a', 'b', 'c'];
  const ANSWERS = [undefined, true, false];
  const settings = ANSWERS.flatMap((a) => ANSWERS.flatMap((b) => ANSWERS.map((c) => new Map([a, b, c].flatMap((answer, index) => (answer === undefined ? [] : [[NAMES[index], answer] as const]))))));

  it.each([[1], [2], [3], [4]])('are in a reading if any setting shows them, and are there what a fresh reading says (%i)', (seed) => {
    const counts = { shown: 0, leftOut: 0, titles: 0 };
    for (let index = 0; index < 120; index++) {
      const dice = diceFor(seed, index);
      const files = { [MAIN]: randomText(dice, 8 + dice(25)), 'one.adoc': randomText(dice, 2 + dice(8), 'include'), 'two.adoc': randomText(dice, 2 + dice(8), 'two.adoc') };
      const surroundings = { files: { 'one.adoc': files['one.adoc'], 'two.adoc': files['two.adoc'] } };
      const all = settings.map((answers) => readWith(files[MAIN], surroundings, answers));
      for (const file of Object.keys(files)) {
        const own = new DocumentReadings(files[MAIN], optionsFor(surroundings)).own(file).readings;
        const lines = new Set(own.flatMap((one) => [...one.lines]));
        for (let line = 1; line <= (all.find((one) => one.lines.has(file))?.lines.get(file)?.length ?? 0); line++) {
          const isShown = all.some((reading) => kindAt(reading, file, line) !== 'skipped');
          expect([index, file, line, lines.has(line)]).toEqual([index, file, line, isShown]);
          counts[isShown ? 'shown' : 'leftOut']++;
        }
        for (const { reading, lines: judged, headings } of own) {
          const fresh = readWith(files[MAIN], surroundings, reading.answers);
          expect([...judged].map((line) => [index, line, kindAt(reading, file, line)])).toEqual([...judged].map((line) => [index, line, kindAt(fresh, file, line)]));
          const named = namesOfHeadings(fresh).filter(({ heading: { place } }) => place.file === file && judged.has(place.line) && (place.repeat ?? 0) === (fresh.firstTimes.get(file)?.[place.line - 1] ?? 0));
          expect(headings.map(({ heading, names, isFirst }) => [heading.place.line, names, isFirst])).toEqual(named.map(({ heading, names, isFirst }) => [heading.place.line, names, isFirst]));
          counts.titles += named.length;
        }
      }
    }
    expect(counts.shown).toBeGreaterThan(1000);
    expect(counts.leftOut).toBeGreaterThan(100);
    expect(counts.titles).toBeGreaterThan(200);
  });
});

const INCLUDE_OF_B = 'include::b.adoc[]\n\n';

describe('what the readings of many conditions cost', () => {
  it('is about the lines around each, not the document once more', () => {
    const [few, many] = [500, 2000].map((count) => {
      const readings = new DocumentReadings(`= T\n\n${regions(count, (index) => `ifdef::x${index}[== T${index}]\n`)}\n${'word\n\n'.repeat(5000)}`, optionsFor());
      const own = readings.own(MAIN);
      expect([own.isExact, own.readings.length]).toEqual([true, count + 1]);
      return readings.linesRead;
    });
    expect(many).toBeLessThan(5 * few);
    expect(many).toBeLessThan(2000 * 150 + 20_000);
  });

  it('is about the lines around each for a file as well that has a line nothing shows', () => {
    const files = { 'a.adoc': 'ifdef::x0+y[]\nifndef::y[]\nnever\nendif::[]\nendif::[]' };
    const text = `= T\n\n${regions(2000, (index) => `ifdef::x${index}[]\ninclude::a.adoc[]\nendif::[]\n\nword\n\n`)}`;
    const readings = new DocumentReadings(text, optionsFor({ files }));
    const { readings: own, isExact } = readings.own('a.adoc');
    // Not every condition was met to look for the last line, so that nobody can say that none shows it.
    expect([isExact, own.map(({ lines }) => [...lines])]).toEqual([false, [[1, 5], [2, 4]]]);
    expect(readings.linesRead).toBeLessThan(250_000);
  });

  it('ends somewhere, without a loss of lines or titles, and that is said', () => {
    const count = 3000;
    const text = `= T\n\n|===\n${regions(count, (index) => `ifdef::x${index}[]\n| a\nendif::[]\n`)}|===\n\n${regions(20, (index) => `ifdef::y${index}[]\n== In ${index}\nendif::[]\n\n`)}include::a.adoc[]`;
    const readings = new DocumentReadings(text, optionsFor({ files: { 'a.adoc': 'ifdef::z[]\nword\nendif::[]' } }));
    const { readings: own, isExact } = readings.own(MAIN);
    expect(isExact).toBe(false);
    expect(new Set(own.flatMap(({ lines }) => [...lines])).size).toBe(text.split('\n').length);
    expect(own.flatMap((one) => one.headings.map(({ heading }) => heading.title)).toSorted()).toEqual(['T', ...Array.from({ length: 20 }, (_, index) => `In ${index}`)].toSorted());
    expect(readings.linesRead).toBeLessThan(5_000_000);
  });

  it.each([[30, 0], [300, 0], [30, 40_000], [300, 40_000]])('is that of a few readings more where the document reaches a limit (%i conditions, %i lines)', (count, lines) => {
    const files = { 'a.adoc': `// tag::t[]\nword\n// end::t[]\n${`${'other words '.repeat(4)}\n`.repeat(lines)}`, 'b.adoc': 'word\n' };
    const text = `${lines === 0 ? 'include::b.adoc[]\n\n'.repeat(10_050) : 'include::a.adoc[tag=t]\n\n'.repeat(180)}${regions(count, (index) => `ifdef::x${index}[]\n== T${index}\nendif::[]\n\n`)}`;
    const readings = new DocumentReadings(text, optionsFor({ files }));
    expect(readings.read(new Map(), true).isLimited).toBe(true);
    const { linesRead } = readings;
    const { readings: own, isExact } = readings.own(MAIN);
    expect([isExact, own.flatMap(({ headings }) => headings).length]).toEqual([false, count]);
    expect(readings.linesRead).toBeLessThan(5 * linesRead);
  });

  it.each([[100, true], [1500, false]])('is so much memory at most, and that is said (%i conditions)', (count, isCertain) => {
    const files = { 'a.adoc': `// tag::t[]\nword\n// end::t[]\n${'\n'.repeat(10_000)}// tag::t[]\nword\n// end::t[]\n` };
    const readings = new DocumentReadings(regions(count, (index) => `ifdef::x${index}[]\ninclude::a.adoc[tag=t]\nendif::[]\n\nword\n\n`), optionsFor({ files }));
    const { readings: own, isExact } = readings.own(MAIN);
    expect([isExact, own.reduce((sum, { lines }) => sum + lines.size, 0)]).toEqual([isCertain, 6 * count + 1]);
  });

  it('is little where a condition stands far above the place at which the document reaches a limit', () => {
    const readings = new DocumentReadings(`ifdef::x[]\n== In\nendif::[]\n\n${'include::b.adoc[]\n\n'.repeat(10_050)}`, optionsFor({ files: { 'b.adoc': 'word\n' } }));
    readings.read(new Map(), true);
    const { linesRead } = readings;
    const { readings: own, isExact } = readings.own(MAIN);
    expect([isExact, own.length, readings.linesRead - linesRead < 100]).toEqual([true, 2, true]);
  });

  it('names the titles from the start again where another setting reaches a limit further down', () => {
    const files = { 'a.adoc': 'ifdef::x[]\n== In\nendif::[]', 'b.adoc': 'word\n' };
    const text = `== Always\n\n${INCLUDE_OF_B.repeat(9980)}== Always\n\ninclude::a.adoc[]\n\n${'word\n\n'.repeat(1000)}ifdef::x[]\n${INCLUDE_OF_B.repeat(50)}== Always\nendif::[]`;
    const namesAfter = (...before: readonly string[]): ReadonlyArray<readonly string[]> => {
      const readings = new DocumentReadings(text, optionsFor({ files }));
      for (const file of before) expect(readings.own(file).readings.flatMap(({ headings }) => headings.map(({ names }) => names))).toEqual([['_in']]);
      return readings.own(MAIN).readings.slice(1).flatMap(({ headings }) => headings.map(({ names }) => names));
    };
    expect(namesAfter('a.adoc')).toEqual([['_always_3']]);
    expect(namesAfter()).toEqual([['_always_3']]);
  });

  it('is found after some dozen settings that show nothing', () => {
    const names = Array.from({ length: 5 }, (_, index) => index);
    // The first way of every condition but the outermost is right only once the outermost takes its second one.
    const conditions = [...names.map((index) => `ifdef::a${index},b${index}[]`), 'ifndef::a0[]'];
    expect(settingOf(inside(...conditions), 'HERE')).toEqual({ a1: true, a2: true, a3: true, a4: true, b0: true });
  });
});

const chapterWith = (inner: (index: number) => string) => (index: number): string => `:n: ${index}\n\n${inner(index)}\n\n== Part\n\ntext {n}`;

/** How often what was found in a book is looked at for all of its files together. */
function looksIn(count: number, chapter: (index: number) => string): number {
  const files = Object.fromEntries(Array.from({ length: count }, (_, index) => [[`c${index}.adoc`, chapter(index)], [`x${index}.adoc`, '== Extra']]).flat());
  const names = Object.keys(files).filter((file) => file.startsWith('c'));
  const looks = new Looks();
  const readings = new DocumentReadings(names.map((file) => `include::${file}[]`).join('\n\n'), { ...optionsFor({ files }), keep: looks.keep });
  readings.read(new Map(), true);
  looks.count = 0;
  const titles = names.map((file) => readings.own(file).readings.flatMap(({ headings }) => headings).length);
  expect(new Set(titles).size).toBe(1);
  return looks.count;
}

describe('the files of a book, looked at one after the other', () => {
  it.each([
    ['without conditions', () => 'text'], ['with the same condition in each', () => 'ifdef::draft[]\n== Draft\nendif::[]'], ['with a condition of its own in each', (index: number) => `ifdef::draft${index}[]\n== Draft\nendif::[]`],
    ['with an include under a condition in each', (index: number) => `ifdef::draft[]\ninclude::x${index}.adoc[]\nendif::[]`],
  ])('are looked at as often in a large book as in a small one, for each file: %s', (_, inner) => {
    const chapter = chapterWith(inner);
    expect(looksIn(80, chapter) / 80).toBeLessThan((looksIn(20, chapter) / 20) * 1.25);
  });
});

describe('the least setting that shows a line', () => {
  const NAMES = ['a', 'b', 'c', 'd'];

  /** A condition as `ifdef::a,b[]` writes it. */
  interface Condition {
    readonly isNegated: boolean;
    readonly needsAll: boolean;
    readonly names: readonly string[];
  }

  type Setting = ReadonlyMap<string, boolean>;

  const isMet = ({ isNegated, needsAll, names }: Condition, setting: Setting): boolean => {
    const isSet = (name: string): boolean => setting.get(name) === true;
    return (needsAll ? names.every(isSet) : names.some(isSet)) !== isNegated;
  };

  /** The rule once more in the plainest way: from the outside in, the first way of each condition with which all can hold. */
  function leastSetting(conditions: readonly Condition[], start: Setting, wanted: Setting = new Map()): Setting | null {
    const setting = new Map([...start, ...wanted]);
    const closed = conditions.find((condition) => !isMet(condition, setting));
    if (closed === undefined) return wanted;
    const wrong = closed.names.filter((name) => setting.get(name) === closed.isNegated);
    const ways = closed.isNegated === closed.needsAll ? wrong.map((name) => [name]) : [wrong];
    for (const way of ways) {
      if (way.some((name) => wanted.has(name))) continue;
      const found = leastSetting(conditions, start, new Map([...wanted, ...way.map((name) => [name, !closed.isNegated] as const)]));
      if (found !== null) return found;
    }
    return null;
  }

  /** A line of an invented document, and the conditions around it. */
  interface WrittenLine {
    readonly text: string;
    readonly around: readonly Condition[];
  }

  /** Invents a document of nothing but conditions and lines of text. */
  function randomLines(dice: Dice, start: Setting): readonly WrittenLine[] {
    const written: WrittenLine[] = [...NAMES.filter((name) => start.get(name)).map((name) => `:${name}: 1`), ''].map((text) => ({ text, around: [] }));
    const open: Condition[] = [];
    for (let step = 0; step < 6 + dice(14); step++) {
      const choice = dice(4);
      const around = [...open];
      if (choice < 2 && open.length < 4) {
        const names = NAMES.filter(() => dice(2) === 0);
        const condition = { isNegated: dice(2) === 0, needsAll: dice(2) === 0, names: names.length === 0 ? ['a'] : names };
        written.push({ text: `${condition.isNegated ? 'ifndef' : 'ifdef'}::${condition.names.join(condition.needsAll ? '+' : ',')}[]`, around });
        open.push(condition);
      } else if (choice === 2 && open.length > 0) {
        open.pop();
        written.push({ text: 'endif::[]', around });
      } else written.push({ text: `text ${step}`, around }, { text: '', around });
    }
    return written;
  }

  it.each([1, 2, 3])('is what a second program finds that knows nothing of documents (%i)', (seed) => {
    let count = 0;
    for (let index = 0; index < 150; index++) {
      const dice = diceFor(seed, index);
      const start: Setting = new Map(NAMES.map((name) => [name, dice(3) === 0]));
      const written = randomLines(dice, start);
      const own = ownOf(written.map(({ text }) => text).join('\n'));
      for (const [at, { text, around }] of written.entries()) {
        if (!text.startsWith('text')) continue;
        const answers: ConditionAnswers | undefined = own.find(({ lines }) => lines.has(at + 1))?.reading.answers;
        const expected = leastSetting(around, start);
        expect(answers && Object.fromEntries(answers)).toEqual(expected === null ? undefined : Object.fromEntries(expected));
        count++;
      }
    }
    expect(count).toBeGreaterThan(300);
  });
});

/** Pairs of conditions that exclude each other, around a line each, which share a name or have one each. */
const conditions = (count: number, hasOwnNames: boolean): string =>
  Array.from({ length: count }, (_, index) => {
    const name = hasOwnNames ? `a${index}` : 'a';
    return `ifdef::${name}[]\nifndef::${name}[]\nword\nendif::[]\nendif::[]\n`;
  }).join('');
const nested = (count: number, inside: string): string => `${Array.from({ length: count }, (_, index) => `ifdef::n${index}[]\n`).join('')}${inside}`;

describe('the conditions of a file', () => {
  it.each([['the same name', false], ['a name each', true]])('take work in line with their number: %s', (_, hasOwnNames) => {
    const [few, many] = [200, 1600].map((count) => workOf(() => new DocumentReadings(conditions(count, hasOwnNames), optionsFor()).own(MAIN)));
    expect(many / few).toBeLessThan(16);
  });

  it('are compared with pauses', () => {
    const readings = new DocumentReadings(conditions(3000, true), optionsFor());
    readings.read(new Map(), true);
    const steps = readings.ownInSteps(MAIN);
    const work: number[] = [];
    for (let isDone = false; !isDone;) work.push(workOf(() => { isDone = steps.next().done === true; }));
    expect(Math.max(...work)).toBeLessThan(work.reduce((sum, one) => sum + one) / 5);
  });

  it('are found inside each other, as are the files in them', () => {
    const readings = new DocumentReadings(nested(20, 'include::a.adoc[]\n<<b>>'), optionsFor({ files: { 'a.adoc': '<<a>>' } }));
    expect(readings.own(MAIN)).toMatchObject({ isExact: true });
    expect(readings.own('a.adoc')).toMatchObject({ isExact: true, readings: [{}] });
  });
});
