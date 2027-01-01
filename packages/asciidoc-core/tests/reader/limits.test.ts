import { AttributeValues } from '../../src/reader/attribute-values';
import { DocumentReadings, readStructure } from '../../src/reader';
import { unsureLines } from '../../src/reader/read-structure';
import { TAG_MARKER_RE } from '../../src/reader/include-selection';
import { imagesWritten } from '../../src/reader/inline-images';
import { MAX_COPIED_LINES } from '../../src/reader/spent';
import { eventsOf, idsOf, kindsOf, optionsFor, read, shownTextsOf, titlesOf } from './reading';
import { workInSteps } from './pauses';
import { workOf } from './work';

/** By file, the lines an include whose text is not known makes doubtful. */
const doubtful = (text: string, files: Readonly<Record<string, string>> = {}) =>
  [...readStructure(text, { file: 'main.adoc', resolveInclude: (target) => (files[target] === undefined ? 'unavailable' : { file: target, content: files[target] }) }).doubtfulLines].map(([file, lines]) => [file, [...lines]]);

/** Images with an id whose titles set an attribute. */
const titled = (count: number): string => Array.from({ length: count }, (_, index) => `[#i${index}]\n.T {set:x:${index}}\nimage::a.png[]\n`).join('\n');

/** What the last title a table has looked up sets. */
const setBelow = (count: number): string | undefined => read(`${titled(count)}\n|===\na|a\n|===`).attributes.get('x');

/** How many names are looked up for so many titles that each set another one, which come before the text. */
function namesLookedUp(titles: number): number {
  const looking = jest.spyOn(AttributeValues.prototype, 'get');
  new DocumentReadings(Array.from({ length: titles }, (_, index) => `[id=]\n== S {set:a${index}:b}\n`).join('\n'), optionsFor()).read(new Map(), true);
  const { length } = looking.mock.calls;
  looking.mockRestore();
  return length;
}

/** A table of which a cell with many lines is asked for again and again. */
const manyCopies = (copies: number): string => `|===\n${`${copies}*a|{counter:x}\n${'x\n\n'.repeat(200)}`.repeat(20)}|===`;

describe('text no author would write', () => {
  it.each([
    ['colons', ':'.repeat(20_000)], ['brackets', '['.repeat(20_000)], ['anchors', '[['.repeat(10_000)], ['braces', '{a'.repeat(10_000)], ['quotes', '"'.repeat(20_000)],
    ['dashes', '- '.repeat(10_000)], ['bars', `|===\n${'|'.repeat(20_000)}\n|===`], ['a title', `== ${'= '.repeat(10_000)}x`], ['directives', `ifndef::a[${'ifndef::a['.repeat(2000)}`],
    ['a wrapped value', `:x: ${'a \\\n'.repeat(5000)}`], ['angle brackets', `= T\n:author: ${'<'.repeat(20_000)}`], ['commas', `= T\nA\n${','.repeat(20_000)}`],
  ])('is read to its end: many %s', (_, text) => {
    expect(kindsOf(text).length).toBe(text.split('\n').length);
  });

  it.each([
    ['joined to a list item', `* a\n+\n----\n${'x\n'.repeat(130_000)}----`], ['indented in a list item', `* a\n\n x\n${'y\n'.repeat(130_000)}`],
    ['of comments in a list item', `* a\n${'// c\n'.repeat(130_000)}b`], ['of comments below the title', `= T\n////\n${'x\n'.repeat(130_000)}////`], ['of attributes below a term', `a::\n${'[b]\n'.repeat(130_000)}c`],
  ])('is read to its end: many lines %s', (_, text) => {
    expect(kindsOf(text).length).toBeGreaterThan(130_000);
  });

  it('is read to its end: many lines of an include with an indent', () => {
    expect(kindsOf('include::a.adoc[indent=0]', { files: { 'a.adoc': ' x\n'.repeat(130_000) } })).toEqual(['include']);
  });

  it.each<readonly [string, (count: number) => string, number]>([
    ['a table with many escaped separators', (count) => `|===\n|${String.raw`\|`.repeat(count)}\n|===`, 50_000],
    ['a table with many quotes', (count) => `[format=csv,cols=1a]\n|===\n"${'""'.repeat(count)}"\n|===`, 50_000],
    ['a table with many repeated cells', (count) => `|===\n${'1000*|a\n'.repeat(count)}|===`, 40_000],
    ['a table with many separators in a cell', (count) => `|===\na|${String.raw`\!`.repeat(count)}\n!===\n${String.raw`!\|`.repeat(count)}\n!===\n|===`, 20_000],
    ['many lines that end with a return', (count) => 'x\r'.repeat(count), 600_000],
    ['many lines below a single return', (count) => `x\r${'y\n'.repeat(count)}`, 600_000],
    ['many lines above a single return', (count) => `${'y\n'.repeat(count)}x\r`, 600_000],
    ['many lines of one value', (count) => `:x: ${'a \\\n'.repeat(count)}`, 130_000],
    ['many counts of a long value', (count) => `:a: ${'x '.repeat(count * 1.5)}\n\n${'{counter:a}\n'.repeat(count)}`, 20_000],
    ['many lines of one value that keeps its line breaks', (count) => `:x: ${'a + \\\n'.repeat(count)}`, 130_000],
    ['many cells in a document with many attributes', (count) => `${Array.from({ length: count * 0.6 }, (_, index) => `:n${index}: v`).join('\n')}\n\n|===\n${'a|{counter:x}\n'.repeat(count)}|===`, 10_000],
  ])('asks for no more work than its length does: %s', (_, text, count) => {
    const work = [count / 8, count].map((many) => workOf(() => expect(kindsOf(text(many)).length).toBe(text(many).split(/[\r\n]/).length)));
    expect(work[1] / work[0]).toBeLessThan(8.4);
  });

  it('counts on from the last character there is', () => {
    expect(read(':a: \u{10FFFF}\n\n{counter:a}').shownAttributes.get('a')).toBe('\u{10FFFF}');
  });

  it('counts on from the end of a long value', () => {
    expect(read(`:a: ${'x '.repeat(30_000)}\n\n${'{counter:a}\n'.repeat(20_000)}`).shownAttributes.get('a')).toHaveLength(59_999);
  });

  it('does not let references fill the memory', () => {
    const start = `:a: ${'x'.repeat(65_000)}\n`;
    expect(read(`${start}:b: ${'{a}'.repeat(9000)}`).attributes.get('b')?.length).toBeLessThan(100_000);
    expect(kindsOf(`${start}\n${'{a}'.repeat(9000)}`)).toEqual(['entry', 'blank', 'text']);
  });

  it('does not let the lines of one value fill the memory', () => {
    const [start, lines] = [`:a: ${'x'.repeat(65_000)}\n`, '{a} + \\\n'.repeat(9000)];
    expect(read(`${start}:b: ${lines}`).attributes.get('b')?.length).toBeLessThan(65_000 + lines.length);
  });

  it('does not let the indent of an include fill the memory', () => {
    const { markup } = read('x\ninclude::a.adoc[indent=1000]\ninclude::a.adoc[indent=1000]', { files: { 'a.adoc': 'x\n'.repeat(200_000) } });
    expect(markup.flatMap((text) => text.lines).reduce((sum, line) => sum + line.text.length, 0)).toBeLessThan(30_000_000);
  });

  it('is not read deeper than 200 blocks in each other', () => {
    const items = Array.from({ length: 300 }, (_, index) => `${'*'.repeat(index + 1)} x`).join('\n');
    const kinds = kindsOf(`${items}\n\n== Below`);
    expect(kinds.filter((kind) => kind === 'too-deep').length).toBeGreaterThan(90);
    expect(kinds.at(-1)).toBe('title');
    expect(kinds.slice(0, 150).every((kind) => kind === 'item')).toBe(true);
  });

  it('ends where a file includes itself', () => {
    const files = { 'a.adoc': 'x\n\ninclude::a.adoc[]\n\ninclude::a.adoc[]\n' };
    expect(titlesOf('include::a.adoc[]\n\n== Below', { files })).toEqual(['section 1 Below']);
    expect(new Set(eventsOf('include', 'include::a.adoc[]', { files }).map((event) => event.outcome))).toEqual(new Set(['read', 'text', 'unavailable']));
  });

  it('does not let entries that double each other fill the memory', () => {
    const entries = Array.from({ length: 60 }, (_, index) => `:a${index + 1}: {a${index}}{a${index}}`).join('\n');
    expect(read(`:a0: xx\n${entries}`).attributes.get('a60')?.length).toBeLessThan(100_000);
  });

  it('has the values of all places up to a sum of their lengths, and all places behind that', () => {
    const { events, markup } = read(`:a: b\n${':a: {a}b\n'.repeat(3000)}\n{a}`);
    const uses = [...events.flatMap((event) => (event.type === 'use' ? event.uses : [])), ...markup.flatMap((text) => text.uses ?? [])];
    expect(uses).toHaveLength(3001);
    expect(uses[0].value).toBe('b');
    const known = uses.findIndex((use) => !('value' in use));
    expect(known).toBeGreaterThan(2500);
    expect(uses.slice(known).every((use) => !('value' in use))).toBe(true);
  });

  it('looks at the lines of a file once for all regions that are taken from it', () => {
    const regions = Array.from({ length: 50 }, (_, index) => `// tag::r${index}[]\nword\n// end::r${index}[]\n`).join('');
    const looking = jest.spyOn(TAG_MARKER_RE, 'exec');
    const includes = Array.from({ length: 50 }, (_, index) => `include::a.txt[tag=r${index}]\n`).join('\n');
    const { markup } = read(includes, { files: { 'a.txt': regions } });
    const looked = looking.mock.calls.length;
    looking.mockRestore();
    expect(markup).toHaveLength(50);
    expect(looked).toBe(100);
  });

  it('looks up a fixed number of titles for a table', () => {
    expect([setBelow(3), setBelow(100), setBelow(150)]).toEqual(['2', '99', '99']);
  });

  it('goes through the names of two places only where these may be the same', () => {
    expect(namesLookedUp(8000) / namesLookedUp(2000)).toBeLessThan(4.5);
  });

  it('goes over a text once for all images in it', () => {
    const text = 'image:a '.repeat(2000) + '\n' + 'image:b[ '.repeat(2000);
    const searching = jest.spyOn(String.prototype, 'indexOf');
    const images = [...imagesWritten(text)];
    let looked = 0;
    for (const [index, [, from = 0]] of searching.mock.calls.entries()) {
      const found = searching.mock.results[index].value;
      looked += (found === -1 ? text.length : found) - from;
    }
    searching.mockRestore();
    expect(images).toEqual([]);
    expect(looked).toBeLessThan(5 * text.length);
  });

  it('looks for the returns in a line once for all places in it', () => {
    const looking = jest.spyOn(String.prototype, 'matchAll');
    // Only an excerpt has a return within a line.
    const uses = (count: number, end = '\rz'): number => {
      looking.mockClear();
      expect(read('include::a.adoc[lines=1]', { files: { 'a.adoc': `${'{x} '.repeat(count)}${end}` } }).markup.flatMap((text) => text.uses ?? [])).toHaveLength(count);
      return looking.mock.calls.filter(([pattern]) => String(pattern) === String(/\r/g)).length;
    };
    const [few, many, none] = [uses(10), uses(1000), uses(1000, '')];
    looking.mockRestore();
    expect([few > 0, many, none]).toEqual([true, few, 0]);
  });

  it('leaves out what is too much of the lines and uses of included files, if the host says how much that is', () => {
    const files = { 'a.adoc': 'a {x} {y}\nb\n', 'b.adoc': '// tag::t[]\n{x}\n// end::t[]\nc\n' };
    const outcomes = (text: string, mostTaken?: number): string[] => {
      const { events, isLimited } = new DocumentReadings(text, { ...optionsFor({ files }), mostTaken }).read(new Map(), true);
      return [...events.flatMap((event) => (event.type === 'include' ? [event.outcome] : [])), ...(isLimited ? ['limited'] : [])];
    };
    const text = 'include::a.adoc[]\n\ninclude::a.adoc[]\n\ninclude::b.adoc[tag=t]';
    expect(outcomes(text)).toEqual(['read', 'read', 'read']);
    // Two lines and two uses each time, and a line with one use.
    expect(outcomes(text, 10)).toEqual(['read', 'read', 'read']);
    expect(outcomes(text, 9)).toEqual(['read', 'read', 'unavailable', 'limited']);
    expect(outcomes(text, 7)).toEqual(['read', 'unavailable', 'read', 'limited']);
  });

  it('counts huge numbers in tables and indents as large ones', () => {
    expect(kindsOf('[cols="99999999*"]\n|===\n9999999*|a\n9999999.9999999+|b\n|===')).toHaveLength(5);
    expect(titlesOf('include::a.adoc[indent=99999999]\n\n== Below', { files: { 'a.adoc': 'x' } })).toEqual(['section 1 Below']);
  });
});

const unsure = (text: string, files?: Record<string, string>): number[] => unsureLines(read(text, { files }), 'main.adoc');

describe('the lines a reading cannot vouch for', () => {
  it('are none when all is known', () => {
    expect(unsure('a\n\ninclude::b.adoc[]\n\nc', { 'b.adoc': 'b' })).toEqual([]);
    expect(unsure('a\n\ninclude::b.adoc[]\n\nc', {})).toEqual([]);
  });

  it('are those a condition leaves out', () => {
    expect(unsure('a\nifdef::x[]\nb\nendif::[]\nc')).toEqual([3]);
  });

  it('are all below an include whose text is not known', () => {
    expect(unsure('a\n\ninclude::b.adoc[]\n\nc')).toEqual([4, 5]);
    const known = readStructure('a\ninclude::b.adoc[]\nc', { file: 'main.adoc', resolveInclude: (target) => (target === 'b.adoc' ? { file: target, content: 'x\ninclude::c.adoc[]\ny' } : 'unavailable') });
    expect([unsureLines(known, 'main.adoc'), unsureLines(known, 'b.adoc'), unsureLines(known, 'nowhere')]).toEqual([[3], [1, 3], []]);
  });

  it('are all of a file that is read below such an include', () => {
    const structure = readStructure('include::a.adoc[]\n\ninclude::nope.adoc[]\n\ninclude::b.adoc[]', {
      file: 'main.adoc', resolveInclude: (target) => (target === 'nope.adoc' ? 'unavailable' : { file: target, content: target === 'a.adoc' ? 'include::c.adoc[]\n\nx' : 'x' }),
    });
    expect(['a.adoc', 'b.adoc', 'c.adoc', 'main.adoc'].map((file) => unsureLines(structure, file))).toEqual([[], [1], [], [4, 5]]);
  });

  it('are those below such an include in a cell too, although another stands below it', () => {
    expect(unsure('|===\na|include::x[]\n== H\n\ninclude::y[]\n|===\n\nb')).toEqual([2, 3, 4, 5, 6, 7, 8]);
  });

  it('are a comment or a joint right above such an include, which can be text for what comes below', () => {
    expect(unsure('* a\n+\ninclude::b.adoc[]')).toEqual([2]);
    expect(unsure('* a\n/// x\ninclude::b.adoc[]')).toEqual([2]);
    expect(unsure('// x\ninclude::b.adoc[]')).toEqual([]);
    expect(unsure('* a\n+\nb\n\ninclude::b.adoc[]')).toEqual([]);
  });

  it('are the rows of a table above such an include, which can make titles of the first ones or complete the last', () => {
    expect(unsure('a\n\n|===\n|b\n|c\ninclude::b.adoc[]\n|===')).toEqual([4, 5, 7]);
    expect(unsure('* a\n+\n|===\n|b\ninclude::b.adoc[]\n|===')).toEqual([4, 6]);
    expect(unsure('|===\n|b\n|===\n\ninclude::b.adoc[]')).toEqual([]);
    const text = '|===\ninclude::a.adoc[]\n|===';
    const structure = readStructure(text, { file: 'main.adoc', resolveInclude: (target) => (target === 'a.adoc' ? { file: target, content: '|b\ninclude::b.adoc[]\n|c' } : 'unavailable') });
    expect([unsureLines(structure, 'a.adoc'), unsureLines(structure, 'main.adoc')]).toEqual([[1, 3], [3]]);
  });

  it('are none for an id right above such an include, which belongs to what it holds', () => {
    for (const text of ['[[q]]\ninclude::b.adoc[]', '== H\n\n[#q]\n.T <<x>>\n\ninclude::b.adoc[]', '* a\n+\n[[q]]\ninclude::b.adoc[]']) expect([text, idsOf(text)]).toEqual([text, ['q']]);
    expect(shownTextsOf('[#q]\n.T <<x>>\ninclude::b.adoc[]')).toEqual(['T <<x>>']);
    expect(idsOf('[[q]]')).toEqual([]);
    expect(idsOf('[[q]]\ninclude::b.adoc[]', { files: {} })).toEqual(['q']);
    expect(idsOf('[[q]]\ninclude::b.adoc[]', { files: { 'b.adoc': '' } })).toEqual([]);
  });

  it('are those that are nested too deep', () => {
    const items = Array.from({ length: 250 }, (_, index) => `${'*'.repeat(index + 1)} x`).join('\n');
    expect(unsure(items).length).toBeGreaterThan(40);
  });

  it('reads the copies of cells no more often than it can afford', () => {
    const [few, many] = [1000, 10_000].map((copies) => workInSteps(new DocumentReadings(manyCopies(copies), optionsFor()).readInSteps(new Map(), true)).reduce((sum, work) => sum + work));
    expect(few).toBeLessThan(1.5 * MAX_COPIED_LINES);
    expect(many).toBeLessThan(1.5 * MAX_COPIED_LINES);
  });

  it('are the line of text above such an include too, which may be a title', () => {
    expect(unsure('a\ninclude::b.adoc[]')).toEqual([1]);
    expect(unsure('a\nifndef::x[]\ninclude::b.adoc[]\nendif::[]')).toEqual([1, 4]);
    for (const line of ['* a', 'a:: b', ' a', 'image::a.png[]', '```js']) expect([line, unsure(`${line}\ninclude::b.adoc[]`)]).toEqual([line, [1]]);
    for (const line of ['----', '== a', '.a', ':a: b', '// a', '[a]']) expect([line, unsure(`${line}\ninclude::b.adoc[]`)]).toEqual([line, []]);
    const known = readStructure('a\ninclude::b.adoc[]', { file: 'main.adoc', resolveInclude: (target) => (target === 'b.adoc' ? { file: target, content: 'include::c.adoc[]' } : 'unavailable') });
    expect(unsureLines(known, 'main.adoc')).toEqual([1]);
  });

  it('are a title that only such an include can part from the line that underlines it', () => {
    expect(unsure('foo\ninclude::b.adoc[]\n---')).toEqual([1, 3]);
    expect(unsure('foo\n---\ninclude::b.adoc[]\n\nbar\n---')).toEqual([4, 5, 6]);
    expect(unsure('[pass]\nfoo\ninclude::b.adoc[]')).toEqual([2]);
  });

  it('are that line too when something without a line of its own stands between', () => {
    expect(unsure('a\nifdef::x[]\nb\nendif::[]\ninclude::b.adoc[]')).toEqual([1, 3]);
    const files: Record<string, string> = { empty: '', blank: 'b\n\n', full: 'x\ny' };
    const below = (name: string) => readStructure(`a\ninclude::${name}[]\ninclude::u[]`, { file: 'main.adoc', resolveInclude: (target) => (files[target] === undefined ? 'unavailable' : { file: target, content: files[target] }) });
    expect(unsureLines(below('empty'), 'main.adoc')).toEqual([1]);
    expect(unsureLines(below('blank'), 'main.adoc')).toEqual([]);
    expect(unsureLines(below('full'), 'main.adoc')).toEqual([]);
    expect(unsureLines(below('full'), 'full')).toEqual([2]);
  });

  it('are the rows of a table only where such an include stands among them', () => {
    expect(doubtful('include::u[]\n\n|===\n|a\n|===')).toEqual([]);
    expect(doubtful('|===\n|a\n|===\n\ninclude::u[]\n\n|===\n|b\n|===')).toEqual([]);
    expect(doubtful('|===\n|a\ninclude::u[]\n|===')).toEqual([['main.adoc', [2]]]);
    expect(doubtful('include::u[]\n\n|===\ninclude::b[]\n|===', { b: '|a\n|b' })).toEqual([]);
    expect(doubtful('|===\n|a\ninclude::b[leveloffset=1]\ninclude::u[]\n|===', { b: '|b' })).toEqual([['main.adoc', [2]], ['b', [1]]]);
  });
});
