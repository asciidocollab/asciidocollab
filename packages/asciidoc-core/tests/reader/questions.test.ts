import { DocumentReadings, idsOfFileInSteps, PlacesLeft, placesOfAttributes, placesOfId, placesOfTargets, placesOfTitles, readIdsInSteps, type IdQuestion, type PlacesIn, type UseQuestion } from '../../src/reader';
import { inOneGo } from '../../src/reader/steps';
import { MAIN, optionsFor, type Surroundings } from './reading';

type Files = Readonly<Record<string, string>>;

/** The places of some files. */
function leftIn(files: Files, placesIn: PlacesIn): PlacesLeft {
  const left = new PlacesLeft();
  for (const [file, content] of Object.entries(files)) left.add(file, placesIn(content));
  return left;
}

/** A document whose readings are counted. */
function countedReadings(text: string, surroundings: Surroundings): { readonly readings: DocumentReadings; readonly count: () => number } {
  const readings = new DocumentReadings(text, optionsFor(surroundings));
  const spy = jest.spyOn(readings, 'readInSteps');
  return { readings, count: () => spy.mock.calls.length };
}

/** Where an attribute is found when nothing else is looked for, and in how many readings. */
function searchFor(name: string, text: string, files: Files = {}, isWanted?: (file: string) => boolean): { readonly places: string[]; readonly readings: number; readonly isAnswered: boolean } {
  const question: UseQuestion = { isAsked: (use) => use.name.toLowerCase() === name, haveImagesOneFolder: false, left: leftIn({ [MAIN]: text, ...files }, placesOfAttributes((one) => one === name)) };
  const { readings, count } = countedReadings(text, { files });
  const found = inOneGo(readings.usesInEverySettingInSteps(isWanted, question));
  return { places: [...found].flatMap(([file, uses]) => uses.map(({ kind, line }) => `${kind} ${file}:${line}`)), readings: count(), isAnswered: !question.left.areIn(() => true) };
}

/** The same for an id. */
function searchForId(id: string, text: string, files: Files = {}): { readonly places: string[]; readonly readings: number } {
  const all: Files = { [MAIN]: text, ...files };
  const { readings, count } = countedReadings(text, { files });
  const found = inOneGo(readIdsInSteps(readings, [questionFor(id, all)]));
  return { places: [...found.symbols, ...found.references].map(({ kind, fileId, range }) => `${kind} ${fileId}:${all[fileId].slice(0, range.from).split('\n').length}`), readings: count() };
}

const questionFor = (id: string, files: Files): IdQuestion => ({ isAsked: (one) => one === id, isAskedLink: (target) => target === id, left: leftIn(files, placesOfId(id)), titles: leftIn(files, placesOfTitles(id)) });

const region = (name: string, content: string): string => `ifdef::${name}[]\n${content}\nendif::[]\n`;

describe('a search for an attribute', () => {
  it('reads the document once where that shows each place, whatever conditions it has', () => {
    expect(searchFor('a', `:a: 1\n\n{a}\n\n${region('x', '{b}')}\n${region('y', '{b}')}`)).toEqual({ places: [`definition ${MAIN}:1`, `reference ${MAIN}:3`], readings: 1, isAnswered: true });
  });

  it('goes on until each place was read', () => {
    const { places, readings } = searchFor('a', `:a: 1\n\n${region('x', '{a}')}\n${region('y', '{b}')}`);
    expect([places, readings]).toEqual([[`definition ${MAIN}:1`, `reference ${MAIN}:4`], 2]);
  });

  it('goes on for a value that is missing so far', () => {
    // The first reading without the condition has no value for it.
    expect(searchFor('a', `${region('x', ':a: 1')}\n${region('x', '{a}')}`)).toMatchObject({ places: [`definition ${MAIN}:2`, `reference ${MAIN}:6`], isAnswered: true });
  });

  it('reads all settings for a place that none of them shows', () => {
    const text = `----\n{a}\n----\n\n${region('x', '{b}')}`;
    expect(searchFor('a', text)).toEqual({ places: [], readings: 2, isAnswered: false });
  });

  it.each([
    ['names it in another setting', `:part: b\n\nifdef::x[:part: a]\n\ninclude::{part}.adoc[]\n`],
    ['stands in a condition', region('x', 'include::a.adoc[]')],
    ['stands in a file that is included twice, and is not read the second time', 'include::c.adoc[]\n\ninclude::c.adoc[]\n'],
  ])('goes on for a file where an include of it %s', (_what, text) => {
    expect(searchFor('a', text, { 'a.adoc': '{a}\n', 'b.adoc': 'Text\n', 'c.adoc': region('x', 'include::a.adoc[]') })).toMatchObject({ places: ['reference a.adoc:1'], readings: 2 });
  });

  it('does not go on for a file that the document cannot reach', () => {
    expect(searchFor('a', `{a}\n\n${region('x', '{b}')}`, { 'other.adoc': '{a}\n' })).toMatchObject({ readings: 1, isAnswered: false });
  });

  it('does not go on for a file that nobody asks for', () => {
    const files = { 'a.adoc': `----\n{a}\n----\n\n${region('x', '{b}')}` };
    expect(searchFor('a', '{a}\n\ninclude::a.adoc[]\n', files, (file) => file === MAIN)).toMatchObject({ places: [`reference ${MAIN}:1`], readings: 1 });
  });

  it('goes on where an include has no text, or the document is too large to be read to its end', () => {
    const text = `{a}\n\ninclude::a.adoc[]\n\n${region('x', '{b}')}`;
    const readingsWith = (options: Partial<ConstructorParameters<typeof DocumentReadings>[1]>): number => {
      const readings = new DocumentReadings(text, { ...optionsFor(), ...options });
      const spy = jest.spyOn(readings, 'readInSteps');
      inOneGo(readings.usesInEverySettingInSteps(undefined, { isAsked: ({ name }) => name === 'a', haveImagesOneFolder: false, left: leftIn({ [MAIN]: text, 'other.adoc': '{a}\n' }, placesOfAttributes((name) => name === 'a')) }));
      return spy.mock.calls.length;
    };
    expect(readingsWith({ resolveInclude: () => 'unavailable' })).toBeGreaterThan(1);
    expect(readingsWith({ resolveInclude: () => ({ file: 'a.adoc', content: 'x\n' }) })).toBe(1);
    expect(readingsWith({ mostTaken: 3, resolveInclude: () => ({ file: 'a.adoc', content: 'x\n'.repeat(20) }) })).toBeGreaterThan(1);
  });
});

describe('a search for an image', () => {
  const text = `image::a.png[]\n\nimage::b.png[]\n\n${region('x', ':imagesdir: x')}\n${region('y', '{b}')}`;

  it.each([[true, 1], [false, 2]])('with one folder in every setting: %j, reads the document at least so often: %i', (haveImagesOneFolder, least) => {
    const { readings, count } = countedReadings(text, {});
    const found = inOneGo(readings.usesInEverySettingInSteps(undefined, { isAsked: ({ name }) => name === 'a.png', haveImagesOneFolder, left: leftIn({ [MAIN]: text }, placesOfTargets((target) => target === 'a.png', ['image::'])) }));
    expect(found.get(MAIN)?.map(({ name }) => name)).toEqual(['a.png']);
    expect(count() === 1).toBe(least === 1);
  });

  it('takes one that is only written for no answer', () => {
    const shown = `----\nimage::a.png[]\n----\n\n${region('x', 'image::a.png[]')}`;
    const { readings, count } = countedReadings(shown, {});
    inOneGo(readings.usesInEverySettingInSteps(undefined, { isAsked: () => true, haveImagesOneFolder: true, left: leftIn({ [MAIN]: shown }, placesOfTargets(() => true, ['image::'])) }));
    expect(count()).toBeGreaterThan(1);
  });
});

describe('a search for an id', () => {
  it.each([
    ['once where that shows each place', `[[a]]\nText <<a>>\n\n${region('x', '[[b]]\nText')}`, [`anchor ${MAIN}:1`, `xref ${MAIN}:2`], 1],
    ['again where only a title can have it', `== A\n\n${region('x', '[[b]]\nText')}`, [], 2],
    ['again for a place that another setting shows', `[[a]]\nText\n\n${region('x', '<<a>>')}`, [`anchor ${MAIN}:1`, `xref ${MAIN}:5`], 2],
    ['again for a title that another setting gives the id', `${region('x', ':idprefix:')}\n== a\n`, [`section ${MAIN}:5`], 2],
    ['again for an id that an attribute makes', `:n: b\n${region('x', ':n: a')}\n[[{n}]]Text\n`, [], 2],
  ])('reads the document %s', (_what, text, places, readings) => {
    expect(searchForId('a', text)).toEqual({ places, readings });
  });

  it('goes on for a file that another setting includes', () => {
    expect(searchForId('a', region('x', 'include::a.adoc[]'), { 'a.adoc': '<<a>>\n' })).toEqual({ places: ['xref a.adoc:1'], readings: 2 });
  });

  it('finds a cross reference in lines that no setting shows', () => {
    expect(searchForId('a', 'ifdef::x[]\nifndef::x[]\n<<a>>\nendif::[]\nendif::[]\n').places).toEqual([`xref ${MAIN}:3`]);
  });

  it.each([['Text\n', 0], ['----\n<<a>>\n----\n', 1]])('reads a chapter with a title of its own without that only where a place is left, as in %j', (below, more) => {
    const content = `= Chapter\n\n[[a]]\nText\n\n${region('x', 'Text')}\n${below}`;
    const alone = new DocumentReadings(content, optionsFor());
    const asChapter = jest.fn(() => new DocumentReadings(content, optionsFor({ start: 'chapter' })));
    const { symbols } = inOneGo(idsOfFileInSteps(alone, asChapter, null, [questionFor('a', { [MAIN]: content })]));
    expect(symbols.map(({ kind, name }) => `${kind} ${name}`)).toEqual(['anchor a']);
    expect(asChapter).toHaveBeenCalledTimes(more);
  });
});

describe('a file that is read by itself', () => {
  it('has its conditions in pieces of their own, so that they are not tried in every way together', () => {
    const text = Array.from({ length: 5 }, (_, index) => `${'Text\n\n'.repeat(8)}${region(`x${index}`, `{a${index}}`)}`).join('\n');
    const readingsOf = (options: Partial<ConstructorParameters<typeof DocumentReadings>[1]>): number => {
      const readings = new DocumentReadings(text, { ...optionsFor(), ...options });
      const spy = jest.spyOn(readings, 'readInSteps');
      expect(inOneGo(readings.usesInEverySettingInSteps()).get(MAIN)).toHaveLength(10);
      return spy.mock.calls.length;
    };
    expect(readingsOf({ startInText: { text: new Map(), early: new Map() } })).toBe(2);
    expect(readingsOf({})).toBeGreaterThan(2);
  });
});
