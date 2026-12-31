import { DocumentReadings, readIdsInSteps, readStructure, type DocumentIds } from '../../src/reader';
import { readIds } from './reading';
import type { ConditionAnswers } from '../../src/reader/conditions';
import { FileTexts, IdCollector } from '../../src/reader/ids-of-reading';
import { takeEverySetting } from '../../src/reader/every-setting';
import { inOneGo } from '../../src/reader/steps';
import { MAIN, optionsFor, type Surroundings } from './reading';

const readingsOf = (text: string, surroundings: Surroundings = {}): DocumentReadings => new DocumentReadings(text, optionsFor({ ...surroundings, attributes: { embedded: '' } }));

/** What is read to find all names of a document. */
function costOf(text: string, surroundings?: Surroundings): { readonly ids: DocumentIds; readonly readings: number; readonly lines: number } {
  const readings = readingsOf(text, surroundings);
  let count = 0;
  const read = readings.readInSteps.bind(readings);
  jest.spyOn(readings, 'readInSteps').mockImplementation((...given) => { count++; return read(...given); });
  const ids = readIds(readings);
  return { ids, readings: count, lines: readings.linesRead };
}

/** A name and where it stands. */
const namesIn = ({ symbols, references }: Pick<DocumentIds, 'symbols' | 'references'>): string[] => [
  ...symbols.map(({ kind, name, fileId, range }) => `${kind} ${name} ${range.from} ${fileId}`), ...references.map(({ target, fileId, range }) => `link ${target} ${range.from} ${fileId}`),
];

/** What a document has with some answers. */
function namesWith(text: string, answers: ConditionAnswers, surroundings: Surroundings): string[] {
  const readings = readingsOf(text, surroundings);
  const reading = readings.read(answers, true);
  const collector = new IdCollector(new FileTexts(readings.texts), false);
  inOneGo(collector.takeInSteps(reading));
  return namesIn({ symbols: collector.foundSymbols, references: collector.foundLinks });
}

/** Every way to tell some names nothing, that they are set, or that they are not. */
const answersFor = ([name, ...others]: readonly string[]): ConditionAnswers[] => (name === undefined ? [new Map()] : answersFor(others).flatMap((answers) => [answers, new Map([...answers, [name, true]]), new Map([...answers, [name, false]])]));

const many = (count: number, make: (index: number) => string): string => Array.from({ length: count }, (_, index) => make(index)).join('\n');

const region = (name: string, content: string): string => `ifdef::${name}[]\n${content}\nendif::[]\n`;

/** So many lines that what stands above and below has nothing in common but its names. */
const APART = `\n${'word\n\n'.repeat(40)}`;

const idsIn = (text: string): string[] => costOf(text).ids.symbols.map(({ name }) => name).toSorted();

describe('the settings a document is read in', () => {
  it.each([[1], [4], [12], [100]])('are two where none of its %i conditions matters to another', (count) => {
    const { ids, readings, lines } = costOf(many(count, (index) => `== Part ${index}\n${APART}${region(`x${index}`, `[[b${index}]]\n<<c${index}>>`)}`));
    expect(readings).toBe(2);
    expect(lines).toBeLessThan(2 * 90 * count + 2);
    expect([ids.symbols.filter(({ kind }) => kind === 'anchor').length, ids.references.length]).toEqual([count, count]);
  });

  it('are two for the same names in every part of a book', () => {
    const files = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`${index}.adoc`, many(4, (name) => `== T ${index} ${name}\n\n${APART}${region(`x${name}`, `[[b${index}-${name}]]\nword`)}`)]));
    const { ids, readings, lines } = costOf(many(50, (index) => `include::${index}.adoc[]\n`), { files });
    expect([readings, ids.symbols.length]).toEqual([2, 400]);
    expect(lines).toBeLessThan(2 * 50 * 4 * 90);
  });

  it('are three where a condition stands within another one', () => {
    expect(costOf(`${region('x', `[[a]]\ntext\n\n${region('y', '[[b]]\ntext')}`)}`).ids.symbols.map(({ name }) => name)).toEqual(['a', 'b']);
  });

  it.each([
    ['titles with the same text', '== T\n', ['_t', '_t', '_t_2', '_t', '_t_2', '_t_3']],
    ['an entry that the others use', '== {n}A\n\n:n: b', ['_na', '_ba', '_na', '_ba', '_ba_2', '_na']],
  ])('are more where they matter to each other, as %s', (_, content, expected) => {
    const { ids } = costOf(many(3, (index) => region(`x${index}`, content)));
    expect(ids.symbols.map(({ name }) => name).toSorted()).toEqual([...expected].toSorted());
  });

  it('are more where the titles have the same text far apart', () => {
    expect(idsIn(many(2, (index) => `${region(`x${index}`, '== T\n')}${APART}`))).toEqual(['_t', '_t', '_t_2']);
  });

  it('are more where one condition gives an id with a number and another one the same without it', () => {
    expect(idsIn(`${region('x', '[[_t]]x')}${APART}${region('y', '[[_t_2]]y')}${APART}== T`)).toEqual(['_t', '_t', '_t_2', '_t_2', '_t_3']);
  });

  it('are those with another value of what the text sets itself', () => {
    expect(idsIn(`:x: 1\n\n== A{x}\n${APART}ifndef::x[]\n[[b]]word\nendif::[]`)).toEqual(['_a', '_a1', '_ax', 'b']);
  });

  it('are all of six where each matters to the others', () => {
    const { ids, readings } = costOf(many(6, (index) => region(`x${index}`, '== T\n')));
    expect(ids.symbols).toHaveLength(1 + 2 + 3 + 4 + 5 + 6);
    expect(readings).toBeLessThanOrEqual(100);
  });

  it('meet a condition that nothing has met before the others are tried together', () => {
    const text = 'ifndef::h[]\n:h: 2\nendif::[]\nifeval::["{d}" == "2"]\nendif::[]\nifeval::["{e}" == "1"]\nendif::[]\nifeval::["{a}" != "1"]\nifndef::c,h[]\n== T8\nendif::[]\nendif::[]\nifdef::c+f[]\nendif::[]\nifndef::g[]\n:g: 2\nendif::[]';
    expect(idsIn(text)).toEqual(['_t8']);
  });

  it.each([
    ['a condition that nothing has met', 'ifndef::d[]\n:d: 2\nifndef::e[]\n:e: 1\n----\nendif::[]\nifeval::["{e}" == "1"]\nendif::[]\nifeval::["{e}" != "1"]\nifeval::["{e}" == "1"]\nifdef::b[]\n== T', '_t'],
    ['a value without what rules it out', 'ifdef::a[]\nendif::[]\nifeval::["{d}" > "1"]\nifdef::d,e[]\nifeval::["{e}" == "2"]\n== T\nendif::[]\nifeval::["{b}" == "1"]\nifeval::["{b}" != "1"]\n----\nendif::[]\nifdef::b[]\n:a!:\nifeval::["{a}" == "2"]\n== T', '_t'],
    ['three together', ':d: 1\nifndef::a[]\n:a: 1\nifndef::b,a[]\n== T\n:d!:\nendif::[]\nifdef::d[]\nifdef::e[]\nifeval::["{b}" == "2"]\n== T', '_t_2'],
    ['two alone', 'ifdef::a+c[]\n== T\nendif::[]\nifndef::b[]\n:a!:\nifndef::e,b[]\n== T', '_t_2'],
    ['those with the same id far apart', `${region('a', '[[_t_3]]w')}${region('b', '[[_t]]w')}\n${region('c', '== T 2')}${APART}${region('d', '[[_t_3]]w')}${APART}ifdef::e[]\n== T`, '_t_3'],
    ['those with a number for the same id', `${region('a', '[[_t]]w')}${region('b', '== T')}${region('c', '== T')}${APART}${region('d', '[[_t_3]]w')}${APART}ifdef::e[]\n== T`, '_t_3'],
  ])('meet %s', (_, text, id) => {
    const last = costOf(text).ids.symbols.filter(({ range }) => range.from === text.lastIndexOf('== T'));
    expect(last.map(({ name }) => name)).toContain(id);
  });

  it('are more where a third one has something in common with each of two others', () => {
    expect(idsIn(['== T\n', '== U\n', '== T\n\n== U\n'].map((content, index) => `${region(`x${index}`, content)}${APART}`).join(''))).toEqual(['_t', '_t', '_t_2', '_u', '_u', '_u_2']);
  });

  it('are not all where each matters only to the next one', () => {
    const { ids, readings } = costOf(many(6, (index) => `${region(`x${index}`, `== T ${index}\n\n== T ${index + 1}\n`)}${APART}`));
    expect(ids.symbols.map(({ name }) => name).toSorted()).toEqual(['_t_0', '_t_1', '_t_1', '_t_1_2', '_t_2', '_t_2', '_t_2_2', '_t_3', '_t_3', '_t_3_2', '_t_4', '_t_4', '_t_4_2', '_t_5', '_t_5', '_t_5_2', '_t_6']);
    expect(readings).toBeLessThan(50);
  });

  it('come with a pause after each', () => {
    const steps = readIdsInSteps(readingsOf(many(7, (index) => region(`x${index}`, '== T\n'))));
    let count = 0;
    while (steps.next().done !== true) count++;
    // Two for each at least, one when it is read and one when it is compared.
    expect(count).toBeGreaterThan(190);
  });

  it('are few where one line asks for thousands of names', () => {
    const { ids, readings } = costOf(`ifdef::${Array.from({ length: 20_000 }, (_, index) => `x${index}`).join(',')}[]\n== T\nendif::[]`);
    expect(ids.symbols.map(({ name }) => name)).toEqual(['_t']);
    expect(readings).toBeLessThan(45);
  });

  it('compare an attribute with each value it is asked for', () => {
    const text = `${region('x', '[[a]]\nword')}[[]]\nifdef::k[]\n[[ ]]\n*word*\nendif::[]\n\nifeval::["{x}" == "1"]\n[[b]]\nword\nendif::[]\n\nifeval::["{x}" == "2"]\n[[c]]\nword\n\nifndef::x[]\n[[d]]\nword\nendif::[]\nendif::[]\n`;
    expect(costOf(`:x: 0\n\n${region('m', ':sectids!:\n\n== No id')}${text}`).ids.symbols.map(({ name }) => name)).toEqual(['a', 'b', 'c']);
  });

  it('are all of three where the third one matters to the others', () => {
    const text = `== Start\n\n${region('x', 'x [[_a]]\n')}word\n\n${region('y', 'y [[_b_2]]\n')}\nword\n\n${region('z', '== A\n\n== B\n\n== B\n')}`;
    expect(namesIn(costOf(text).ids).toSorted()).toEqual([...new Set(answersFor(['x', 'y', 'z']).flatMap((answers) => namesWith(text, answers, {})))].toSorted());
  });

  it('are none in which an attribute that is not set has a value', () => {
    const text = ':k: 1\n\nifeval::["{k}" == "2"]\n[[a]]\nword\nendif::[]\n\nifndef::k[]\n[[b]]\nword\nendif::[]\n\nifeval::["{k}" == "3"]\n[[c]]\nifndef::k[]\n[[d]]\nendif::[]\nword\nendif::[]';
    expect(costOf(text).ids.symbols.flatMap(({ kind, name }) => (kind === 'anchor' ? [name] : []))).toEqual(['a', 'b', 'c']);
  });

  it('start with what the document is read with', () => {
    const text = `${region('x', '== T\n')}\n${region('y', '== T\n')}`;
    const readings = new DocumentReadings(text, { ...optionsFor(), answers: new Map([['x', true]]) });
    expect(readIds(readings).symbols.map(({ name }) => name).toSorted()).toEqual(['_t', '_t', '_t_2']);
    expect(readIds(new DocumentReadings('== T', { file: MAIN })).symbols.map(({ name }) => name)).toEqual(['_t']);
  });

  it('do not go on without an end', () => {
    const { readings } = costOf(many(30, (index) => region(`x${index}`, '== T\n')));
    expect(readings).toBeLessThanOrEqual(100);
  });

  it('show all that any other setting shows', () => {
    const contents = ['== T\n', '=== {a}\n', '[[_t]]\ntext <<_t>>\n', '[[_t_2]]\ntext\n', '----', ':a: T\n', ':x: 1\n', ':y!:\n', '* item\n', '+', '[discrete]', '|===', '|a', 'text\n', '////', '=== {counter:n}\n', 'include::a.adoc[]\n'];
    const files = { 'a.adoc': 'ifndef::y[]\n== T\n\n<<a>>\nendif::[]\n' };
    let seed = 7;
    const next = (below: number): number => { seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31; return Math.floor((seed / 2 ** 31) * below); };
    const condition = (): string => `${['ifdef', 'ifndef'][next(2)]}::${['x', 'y', 'z', 'x,y', 'y+z'][next(5)]}[]`;
    for (let count = 0; count < 300; count++) {
      const text = many(4 + next(4), () => (next(3) === 0 ? `${contents[next(contents.length)]}\n` : `${condition()}\n${contents[next(contents.length)]}\n${next(4) === 0 ? `${condition()}\n${contents[next(contents.length)]}\nendif::[]\n` : ''}endif::[]\n`));
      const found = new Set(namesIn(readIds(readingsOf(text, { files }))));
      const all = answersFor(['x', 'y', 'z']).flatMap((answers) => namesWith(text, answers, { files }));
      expect({ text, missing: [...new Set(all)].filter((name) => !found.has(name)) }).toEqual({ text, missing: [] });
    }
  });
});

/** Conditions that all matter to each other, above so many lines of the same text. */
const withConditions = (line: string, count = 200): string => `${many(6, (index) => region(`x${index}`, '== T\n'))}\n${`${line}\n\n`.repeat(count)}`;

const workOf = (text: string): number => readStructure(text, optionsFor()).work;

/** In how many settings all uses of a document are looked for. */
function readingsFor(text: string): number {
  const readings = readingsOf(text);
  const reading = jest.spyOn(readings, 'readInSteps');
  inOneGo(readings.usesInEverySettingInSteps());
  return reading.mock.calls.length;
}

describe('what the reading of a document costs', () => {
  it('is counted in lines, and in uses of attributes or characters where there are more of these', () => {
    expect([workOf('word\n'.repeat(99)), workOf('{x} '.repeat(3000)), workOf(`:x: ${'{y}'.repeat(3000)}`), workOf('x'.repeat(400_000))]).toEqual([100, 3000, 3000, 1000]);
  });

  it('counts a cell that is a document as several lines, in which another setting reads it again', () => {
    expect(workOf(`|===\n${'a|x\n'.repeat(100)}|===`)).toBe(602);
    const settings = [`|===\n${'|x\n'.repeat(1000)}|===\n`, `|===\n${'a|x\n'.repeat(1000)}|===\n`].map((table) => readingsFor(`${withConditions('{b}')}${table}`));
    expect(settings[1]).toBeLessThan(settings[0]);
  });

  it('decides in how many settings it is read', () => {
    const short = readingsFor(withConditions('{b}'));
    expect(short).toBeGreaterThan(60);
    expect(readingsFor(withConditions('{b}'.repeat(400)))).toBeLessThan(short / 10);
    // Read once more for what a title further down sets, it costs twice as much.
    const [once, twice] = ['', '{set:x:A}'].map((text) => readingsFor(`${withConditions('{b}'.repeat(200))}[id=]\n== S ${text}`));
    expect(twice).toBeLessThan(once);
  });

  it('is not kept: each reading is handed over before the next one is made', () => {
    const readings = readingsOf(withConditions('{b}', 1));
    const order: string[] = [];
    const settings = takeEverySetting({
      *read(answers, near) {
        order.push('read');
        return yield* readings.readInSteps(answers, true, null, near);
      },
      piecesOf: (reading) => readings.piecesOf(reading),
    }, new Map(), MAIN, (_, isDocument) => {
      order.push(isDocument ? 'take the document' : 'take');
      return [];
    });
    inOneGo(settings);
    expect(order.slice(0, 4)).toEqual(['read', 'take the document', 'read', 'take']);
    expect(order.join(' ')).not.toContain('take take');
  });
});
