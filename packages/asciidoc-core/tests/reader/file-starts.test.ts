import { DocumentReadings, readStructure, type FileViews } from '../../src/reader';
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
    ['a file in the header', `= T\n:k: a\n${INCLUDE}\n\nx`, ['a', 'a', 'a']],
    ['an entry in a cell, of which the conditions know nothing as the table is read first', `|===\na|\n:k: a\n\n${INCLUDE}\n|===`, [undefined, 'a', 'a']],
    ['a cell that is there twice, of which the first copy counts', `|===\n2*a|\nx {set:k:a}{counter:n}\n${INCLUDE}\n|===`, [undefined, 'a', undefined]],
    ['a title further down in the cell, which the text sees', `|===\na|\n${INCLUDE}\n\n[id=]\n== S {set:k:a}\n|===`, [undefined, 'a', undefined]],
  ])('come from %s', (_, text, expected) => {
    expect(startIn(text, text.includes('= T\n:k: a\ninclude') ? ':j: {k}' : undefined)).toEqual(expected);
  });

  it('are there for a file that holds nothing', () => {
    expect(startIn(`:k: a\n\n${INCLUDE}\n`, '')).toEqual(['a', 'a', 'a']);
  });

  it('are not there for a file the document does not include, or only where a condition is met', () => {
    expect(readingsOf('x').startOf(CHAPTER)).toBeNull();
    expect(readingsOf(`:k: a\n\n----\n${INCLUDE}\n----`).startOf(CHAPTER)).toBeNull();
    expect(readingsOf(`ifdef::x[]\n${INCLUDE}\nendif::[]`).startOf(CHAPTER)).toBeNull();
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

describe('a file read alone', () => {
  const views: FileViews = { parser: new Map([['k', 'a']]), text: new Map([['k', 'b']]), early: new Map([['k', 'c']]) };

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
