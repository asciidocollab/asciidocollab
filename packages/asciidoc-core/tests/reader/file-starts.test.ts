import { DocumentReadings, readStructure, type FileViews } from '../../src/reader';
import { inOneGo } from '../../src/reader/steps';
import { optionsFor } from './reading';

const CHAPTER = 'chapter.adoc';
const INCLUDE = `include::${CHAPTER}[]`;

const readingsOf = (text: string, chapter = '{k}', files: Readonly<Record<string, string>> = {}): DocumentReadings => new DocumentReadings(text, optionsFor({ files: { [CHAPTER]: chapter, ...files } }));

/** What the attribute `k` is where the chapter starts: for conditions, for the text, and for the text of items and cells. */
function startIn(text: string, chapter?: string): ReadonlyArray<string | undefined> {
  const start = readingsOf(text, chapter).startOf(CHAPTER);
  return [start?.parser, start?.text, start?.early].map((view) => view?.get('k'));
}

describe('the attributes an included file starts with', () => {
  it.each<[string, string, ReadonlyArray<string | undefined>]>([
    ['an entry in the header', `= T\n:k: a\n\n${INCLUDE}`, ['a', 'a', 'a']],
    ['an entry right above, which the text sees from the next block on', `x\n\n:k: a\n${INCLUDE}`, ['a', 'a', 'a']],
    ['an entry that unsets it right above', `:k: a\n\nx\n\n:k!:\n${INCLUDE}`, [undefined, undefined, undefined]],
    ['a text, which conditions do not see', `{set:k:a}\n\n${INCLUDE}`, [undefined, 'a', undefined]],
    ['the text of an item, which only the text of other items sees', `* {set:k:a}\n\n${INCLUDE}`, [undefined, undefined, 'a']],
    ['the line above in the same paragraph', `:k: b\n\nx {set:k:a}\n${INCLUDE}`, ['b', 'a', 'b']],
    ['the line above in the same item', `* x {set:k:a}\n${INCLUDE}`, [undefined, 'a', 'a']],
    ['nothing below the include', `${INCLUDE}\n\n:k: a\n\n{set:k:b}`, [undefined, undefined, undefined]],
    ['a block joined to a list item', `* x\n+\n{set:k:a}\n+\n--\n${INCLUDE}\n--`, [undefined, 'a', undefined]],
    ['the first of two includes', `:k: a\n\n${INCLUDE}\n\n:k: b\n\n${INCLUDE}`, ['a', 'a', 'a']],
    ['the place where it is no sample any more', `:k: a\n\n----\n${INCLUDE}\n----\n\n:k: b\n\n${INCLUDE}\n\n:k: c\n\n${INCLUDE}`, ['b', 'b', 'b']],
    ['the place in an example where it is no sample any more', `====\n:k: a\n\n----\n${INCLUDE}\n----\n\n:k: b\n\n${INCLUDE}\n====`, ['b', 'b', 'b']],
    ['the place in an example where it is no comment any more', `====\n:k: a\n\n////\n${INCLUDE}\n////\n\n:k: b\n\n${INCLUDE}\n====`, ['b', 'b', 'b']],
    ['a file in the header', `= T\n:k: a\n${INCLUDE}\n\nx`, ['a', 'a', 'a']],
    ['an entry in a cell, of which the conditions know nothing as the table is read first', `|===\na|\n:k: a\n\n${INCLUDE}\n|===`, [undefined, 'a', 'a']],
    ['a cell that is there twice, of which the first copy counts', `|===\n2*a|\nx {set:k:a}{counter:n}\n${INCLUDE}\n|===`, [undefined, 'a', undefined]],
    ['a place below a table, where the text goes on as above it', `:k: a\n\n{set:k:b}\n\n|===\na|x\n|===\n\n${INCLUDE}`, ['a', 'b', 'a']],
    ['a title further down in the cell, which the text sees', `|===\na|\n${INCLUDE}\n\n[id=]\n== S {set:k:a}\n|===`, [undefined, 'a', undefined]],
  ])('come from %s', (_, text, expected) => {
    expect(startIn(text, text.includes('= T\n:k: a\ninclude') ? ':j: {k}' : undefined)).toEqual(expected);
  });

  it.each<[string, string, string | undefined]>([
    ['outside of tables, where they are those of conditions', `:k: a\n\n{set:k:b}\n\n${INCLUDE}`, 'a'],
    ['below an entry of their cell', `|===\na|\n:k: a\n\n${INCLUDE}\n|===`, 'a'],
    ['below a text of their cell, which the parser does not carry out', `|===\na|\n:k: a\n\nx {set:k:b}\n\n${INCLUDE}\n|===`, 'a'],
    ['in a cell below a text, which the parser does not carry out', `x {set:k:b}\n\n|===\na|\n${INCLUDE}\n|===`, undefined],
    ['in the cell below the one with an entry', `|===\na|\n:k: a\n\na|\n${INCLUDE}\n|===`, undefined],
    ['in the cell of a table in a cell', `|===\na|\n!===\na!\n:k: a\n\n${INCLUDE}\n!===\n|===`, 'a'],
    ['below a table in a cell, in the cell around it', `|===\na|\n:k: a\n\n!===\na!\n:j: b\n!===\n\n${INCLUDE}\n|===`, 'a'],
    ['below the table', `|===\na|\n:k: a\n|===\n\n${INCLUDE}`, undefined],
  ])('are for blocks %s', (_, text, expected) => {
    expect(readingsOf(text).startOf(CHAPTER)?.blocks.get('k')).toBe(expected);
  });

  it('are at the start of a cell those of its own document, also where the file sets something first', () => {
    expect(startIn(`:k: a\n\n{set:k:b}\n\n|===\na|\n${INCLUDE}\n|===`, ':j: x\n\n{k}')).toEqual(['a', 'a', 'a']);
  });

  it('are there for a file that holds nothing', () => {
    expect(startIn(`:k: a\n\n${INCLUDE}\n`, '')).toEqual(['a', 'a', 'a']);
  });

  it.each([['holds nothing', INCLUDE], ['has no such part', `include::${CHAPTER}[tag=none]`]])('are those at the include for a file that %s, whatever is set below', (_, include) => {
    expect(startIn(`:k: a\n\n${include}\n[verse]\nx {set:k:b}\n\n:k: c\n`, '')).toEqual(['a', 'a', 'a']);
  });

  it('are not there for a file the document does not include, or only where a condition is met', () => {
    expect(readingsOf('x').startOf(CHAPTER)).toBeNull();
    expect(readingsOf(`:k: a\n\n----\n${INCLUDE}\n----`).startOf(CHAPTER)).toBeNull();
    expect(readingsOf(`ifdef::x[]\n${INCLUDE}\nendif::[]`).startOf(CHAPTER)).toBeNull();
  });

  it('are found for a file that only a condition brings, with the least that it needs', () => {
    const under = (text: string): unknown => inOneGo(readingsOf(text).startUnderConditionInSteps(CHAPTER))?.parser.get('k');
    expect(under(`:k: a\n\nifdef::x[]\n:k: b\n\n${INCLUDE}\nendif::[]`)).toBe('b');
    expect(under(`:k: a\n\n${INCLUDE}\n\nifdef::x[]\n:k: b\n\n${INCLUDE}\nendif::[]`)).toBe('a');
    expect(under(`:k: a\n\n----\n${INCLUDE}\n----`)).toBeUndefined();
    expect(inOneGo(readingsOf('x').startUnderConditionInSteps(CHAPTER))).toBeNull();
  });

  it('take one look at the lines around the includes for all files that start there', () => {
    const files = Object.fromEntries(Array.from({ length: 50 }, (_, index) => [`f${index}.adoc`, `:k${index}: a`]));
    const readings = readingsOf(Object.keys(files).map((file) => `include::${file}[]`).join('\n'), '', files);
    readings.read(new Map(), true);
    const before = readings.linesRead;
    expect(Object.keys(files).map((file) => readings.startOf(file)?.parser.has(`k${Number(file.slice(1, -5)) - 1}`))).toEqual([false, ...Array.from({ length: 49 }, () => true)]);
    expect(readings.linesRead - before).toBeLessThanOrEqual(102);
  });
});

describe('the attributes where the header ends', () => {
  it.each<[string, string, string | undefined]>([
    ['an entry in the header', '= T\n:k: a\n\nx', 'a'],
    ['the last one of them', '= T\n:k: a\n:k: b\n\nx', 'b'],
    ['an entry above a text without a title', ':k: a\n\nx', 'a'],
    ['an entry above a block that has attributes', '= T\n:k: a\n\n[abstract]\nx\n\n:k: b', 'a'],
    ['a file in the header', `= T\n${INCLUDE}\n\nx`, 'c'],
    ['no entry below it', '= T\n\n:k: a\n\nx', undefined],
    ['nothing in an empty document', '', undefined],
  ])('are those of %s', (_, text, expected) => {
    expect(readingsOf(text, ':k: c').headerAttributes().get('k')).toBe(expected);
  });

  it('are none where nothing is read', () => {
    expect(new DocumentReadings('', { file: 'main.adoc' }).headerAttributes().has('k')).toBe(false);
  });

  it('take no look at the lines below', () => {
    const readings = readingsOf(`= T\n:k: a\n\n${'x\n\n'.repeat(500)}`);
    readings.headerAttributes();
    expect(readings.linesRead).toBeLessThan(10);
  });
});

describe('a file read alone', () => {
  const parser = new Map([['k', 'a']]);
  const views: FileViews = { parser, blocks: parser, text: new Map([['k', 'b']]), early: new Map([['k', 'c']]) };

  it('starts with what each of those who ask for attributes finds in the document around it', () => {
    const { events, markup } = readStructure('ifeval::["{k}" == "a"]\nimage::{k}.png[]\nendif::[]\n\n* {k}\n\n{k}', { ...optionsFor(), attributes: views.parser, startInText: views });
    const values = [...events.flatMap((event) => (event.type === 'use' ? event.uses : [])), ...markup.flatMap(({ uses = [] }) => uses)].map(({ value }) => value);
    expect(values).toEqual(['a', 'a', 'c', 'b']);
  });

  it('has nothing at its top that the document around it has unset, though every document starts with it', () => {
    const start = readingsOf(`:sectids!:\n\n${INCLUDE}`).startOf(CHAPTER);
    expect(start?.parser.has('table-caption')).toBe(true);
    const { attributes } = readStructure('x', { file: CHAPTER, attributes: start?.parser, startInText: start ?? undefined });
    expect(attributes.has('sectids')).toBe(false);
    expect(attributes.get('table-caption')).toBe('Table');
  });

  it('is read anew where only the text starts with something else', () => {
    const options = { ...optionsFor(), attributes: views.parser };
    const first = new DocumentReadings('{k}\n', { ...options, startInText: views });
    first.read(new Map(), true);
    for (const [startInText, value] of [[{ ...views, text: new Map([['k', 'd']]) }, 'd'], [undefined, 'a']] as const) {
      const reading = new DocumentReadings('{k}\n', { ...options, startInText }, first).read(new Map(), true);
      expect(reading.markup[0].uses?.[0].value).toBe(value);
    }
  });
});
