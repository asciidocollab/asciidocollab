import { DocumentReadings, filesOf, type FilesOfReading, type IncludeEvent } from '../../src/reader';
import { MAIN, optionsFor, type Surroundings } from './reading';

const filesIn = (text: string, surroundings?: Surroundings, fileOf?: (include: IncludeEvent) => string | null): FilesOfReading =>
  filesOf(new DocumentReadings(text, optionsFor(surroundings)).read(new Map(), true), MAIN, fileOf);

/** Which of the files a document only shows as they are written. */
const examplesIn = (text: string, files: Readonly<Record<string, string>>): readonly string[] => [...filesIn(text, { files }).examples];

describe('the files of a document', () => {
  it('come in its order, each once', () => {
    const files = { 'b.adoc': 'b\n\ninclude::a.adoc[]', 'a.adoc': 'a', 'left-out.adoc': 'c' };
    expect(filesIn('include::b.adoc[]\n\ninclude::a.adoc[]\n\nifdef::x[]\ninclude::left-out.adoc[]\nendif::[]', { files })).toEqual({ files: [MAIN, 'b.adoc', 'a.adoc'], examples: new Set(), missing: [] });
  });

  it('have those among them whose text is not known, where somebody can say which they are', () => {
    const text = 'include::a.adoc[]\n\ninclude::b.adoc[]';
    expect(filesIn(text).files).toEqual([MAIN]);
    expect(filesIn(text, {}, ({ target }) => (target === 'a.adoc' ? target : null)).files).toEqual([MAIN, 'a.adoc']);
  });

  it.each<[string, string, readonly string[]]>([
    ['between two fences', '----\ninclude::a.adoc[]\n----', ['a.adoc']],
    ['between two fences, and once more as text', '----\ninclude::a.adoc[]\n----\n\ninclude::a.adoc[]', []],
    ['between two fences twice', '----\ninclude::a.adoc[]\n----\n\n....\ninclude::a.adoc[]\n....', ['a.adoc']],
    ['in a verse, which has text in it', '[verse]\n____\ninclude::a.adoc[]\n____', []],
    ['below a fence that nothing closes', '----\ninclude::a.adoc[]', []],
    ['below a listing', '----\nx\n----\n\ninclude::a.adoc[]', []],
  ])('are examples where they stand only %s', (_, text, examples) => {
    expect(examplesIn(text, { 'a.adoc': 'a' })).toEqual(examples);
  });

  it('are no examples below a fence that another file closes', () => {
    expect(examplesIn('x\n\ninclude::opens.adoc[]\n\n----', { 'opens.adoc': '----\ninclude::a.adoc[]', 'a.adoc': 'a' })).toEqual([]);
  });

  it('are examples too where another example includes them', () => {
    expect(examplesIn('----\ninclude::a.adoc[]\n----', { 'a.adoc': 'include::b.adoc[]', 'b.adoc': 'b' })).toEqual(['a.adoc', 'b.adoc']);
  });
});

const areExamples = (text: string): boolean[] => filesIn(text, { files: {} }).missing.map(({ isExample }) => isExample);

describe('the includes that bring nothing', () => {
  it('come once for each file they name, however often the file they stand in is included', () => {
    const files = { 'a.adoc': 'include::{f}.adoc[]' };
    const { missing } = filesIn(':f: x\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]\n\n:f: y\n\ninclude::a.adoc[]', { files });
    expect(missing.map(({ file, target }) => `${file} ${target}`)).toEqual(['a.adoc x.adoc', 'a.adoc y.adoc']);
  });

  it('have their place, and what they name', () => {
    const text = ':f: gone\n\ninclude::{f}.adoc[]\n\n----\ninclude::{f}.txt[]\n----';
    const { missing } = filesIn(text, { files: {} });
    expect(missing.map(({ file, target, range, isExample }) => [file, target, text.slice(range.from, range.to), isExample])).toEqual([
      [MAIN, 'gone.adoc', 'include::{f}.adoc[]', false], [MAIN, 'gone.txt', 'include::{f}.txt[]', true],
    ]);
  });

  it('may be meant as examples only where the file they stand in has both fences', () => {
    const files = { 'opens.adoc': '----\ninclude::a.adoc[]' };
    expect(filesIn('x\n\ninclude::opens.adoc[]\n\n----', { files }).missing.map(({ isExample }) => isExample)).toEqual([false]);
  });

  it('may be meant as examples below a fence that nothing closes, and not between those of an open block', () => {
    expect(areExamples('----\ninclude::a.adoc[]')).toEqual([true]);
    expect(areExamples('====\ninclude::a.adoc[]\n====')).toEqual([false]);
  });
});
