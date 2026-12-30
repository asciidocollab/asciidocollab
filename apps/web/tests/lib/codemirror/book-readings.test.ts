import { inOneGo } from '@/lib/steps';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import type { FileReading } from '@/lib/codemirror/file-reading';
import { projectOf } from './helpers/project-of';

const CHAPTER = 'c.adoc';
const MAIN = 'main.adoc';

const readingOf = ({ book, getContent }: ProjectSymbolIndex, file: string, content = getContent(file) ?? ''): FileReading => inOneGo(book.linesInSteps(file, content));

/** The titles of a file, each as `LINE hLEVEL ID`, with what else is to say of it. */
const titlesIn = (index: ProjectSymbolIndex, file: string, content?: string): string[] =>
  readingOf(index, file, content).titles.map(({ line, level, madeId, isShown, isInCell, isDiscrete }) =>
    [line, `h${level + 1}`, madeId ?? '-', ...(isShown ? [] : ['left out']), ...(isInCell ? ['in a cell'] : []), ...(isDiscrete ? ['discrete'] : [])].join(' '));

/** The titles of a chapter that a main file includes. */
const inBook = (main: string, chapter: string, attributes?: Record<string, string>): string[] => titlesIn(projectOf({ [MAIN]: main, [CHAPTER]: chapter }, { open: CHAPTER, attributes }), CHAPTER);

const deadLinksIn = (index: ProjectSymbolIndex, file = MAIN): string[] =>
  inOneGo(index.book.deadLinksInSteps(file, index.getContent(file) ?? '', (target) => index.resolveXref(target) !== 'unresolved')).links.map(({ target }) => target);

const include = 'include::c.adoc[]';

describe('the titles of a file as its document has them', () => {
  test.each([
    ['a dash line in a source paragraph', '[source]\ncode\n-------\nmore\n\n== After', ['6 h2 _after']],
    ['a text of two lines below a title', '= A\n\n= B\none\ntwo\n\n== Foo', ['1 h1 -', '3 h1 _b', '7 h2 _foo']],
    ['a discrete title in an example block', '====\n[discrete]\n== Size\n====', ['3 h2 _size discrete']],
    ['a title with an apostrophe', "== What's new?", ['1 h2 _whats_new']],
    ['titles in other languages', '== Über Größe\n\n== 日本語 の', ['1 h2 _über_größe', '3 h2 _日本語_の']],
    ['two titles with one text', '== A\n\n== A', ['1 h2 _a', '3 h2 _a_2']],
    ['a title with an id of its own', '[[own]]\n== A', ['2 h2 -']],
    ['a title in a table', '|===\na|\n== In\n|===\n\n== Below', ['3 h2 _in in a cell', '6 h2 _below']],
    ['a title that a condition holds on its line', ':draft:\n\nifdef::draft[== Draft]', ['3 h2 _draft']],
    ['a line that looks like a title', 'text\n== no title', []],
    ['a man page', '= cmd(1)\n:doctype: manpage\n\n== NAME\n\ncmd - does it\n\n== SYNOPSIS\n\ncmd', ['1 h1 -', '4 h2 _name', '8 h2 _synopsis']],
  ])('%s', (_, content, titles) => {
    expect(titlesIn(projectOf({ [MAIN]: content }), MAIN)).toEqual(titles);
  });

  test.each([
    ['an open text', `text\n${include}`, '== First\n\n== Second', ['3 h2 _second']],
    ['a term without a text', `term::\n${include}`, '== First\n\n== Second', ['3 h2 _second']],
    ['an open listing', `----\n${include}`, '== First\n', []],
    ['an open example', `====\n${include}\n====`, '== First\n', []],
    ['a style above', `[quote]\n${include}`, '== First', ['1 h2 _first']],
    ['the mark of a discrete title', `[discrete]\n${include}`, '== First', ['1 h2 _first discrete']],
    ['a listing that the chapter closes', `----\ncode\n${include}`, '----\n\n== Below', ['3 h2 _below']],
    ['a title of the same text', `== A\n\n${include}`, '== A', ['1 h2 _a_2']],
    ['a table cell', `|===\na|\n${include}\n|===`, '== In', ['1 h2 _in']],
  ])('below %s of the main file', (_, main, chapter, titles) => {
    expect(inBook(main, chapter)).toEqual(titles);
  });

  test.each([
    [':leveloffset: 2\n\ninclude::c.adoc[leveloffset=1]', {}, 'h3'],
    ['include::c.adoc[leveloffset=+1]', { leveloffset: '1' }, 'h4'],
    [':lo: +1\n\ninclude::c.adoc[leveloffset={lo}]', {}, 'h3'],
    // An offset of 0 at the top of the chapter counts against that of the project.
    ['include::c.adoc[leveloffset=-1]', { leveloffset: '1' }, 'h2'],
    ['nothing', { leveloffset: '1' }, 'h3'],
    // There is no deepest level, and none above that of a document.
    ['include::c.adoc[leveloffset=+6]', {}, 'h8'],
    [':leveloffset: -4\n\ninclude::c.adoc[]', {}, 'h1'],
  ])('at the level %j gives it', (main, attributes, level) => {
    expect(inBook(main, '== C', attributes)).toEqual([`1 ${level} _c`]);
  });

  it('keeps those of a sample between two fences, as if it were a document of its own', () => {
    const sample = '= Sample\n\n== One';
    expect(inBook(`----\n${include}\n----`, sample)).toEqual(['1 h1 -', '3 h2 _one']);
    expect(inBook(`____\n${include}\n____`, sample)).toEqual([]);
  });

  it('reads a file alone below a file whose text is not there yet', () => {
    const index = projectOf({ [MAIN]: `include::late.adoc[]\n${include}`, [CHAPTER]: '== C', 'late.adoc': null });
    expect(titlesIn(index, CHAPTER)).toEqual(['1 h2 _c']);
    expect(titlesIn(projectOf({ [MAIN]: `${include}\n\ninclude::late.adoc[]`, [CHAPTER]: '== C', 'late.adoc': null }), CHAPTER)).toEqual(['1 h2 _c']);
  });

  it('knows the file by a text that is newer than the indexed one', () => {
    const index = projectOf({ [MAIN]: `== A\n\n${include}\n\n== End`, [CHAPTER]: 'text' });
    expect(titlesIn(index, CHAPTER, 'text\n\n== A')).toEqual(['3 h2 _a_2']);
    expect(titlesIn(index, MAIN, `= Book\n\n${include}\n\n== End`)).toEqual(['1 h1 -', '5 h2 _end']);
  });
});

describe('lines that a condition leaves out', () => {
  it('are read with what the condition needs, and only them', () => {
    const index = projectOf({ [MAIN]: 'ifdef::web,print[]\nifndef::web[]\n== Print only\nendif::[]\nendif::[]\n\n== All' });
    const { titles, leftOut, unknown } = readingOf(index, MAIN);
    expect(titles.map(({ title, isShown }) => [title, isShown])).toEqual([['Print only', false], ['All', true]]);
    expect([...leftOut]).toEqual([3]);
    expect(unknown.size).toBe(0);
  });

  it('are none where one of the places of a file shows them, and the first such place counts', () => {
    const part = 'ifeval::["{part}" == "b"]\n== B\nendif::[]\n\n== A';
    const index = projectOf({ [MAIN]: `:part: a\n\n${include}\n\n:part: b\n\ninclude::c.adoc[leveloffset=+1]`, [CHAPTER]: part });
    expect(titlesIn(index, CHAPTER)).toEqual(['2 h3 _b', '5 h2 _a']);
    expect(readingOf(index, CHAPTER).leftOut.size).toBe(0);
  });

  it('are those of a whole file that only a condition brings in, after a change too', () => {
    const index = projectOf({ [MAIN]: `ifdef::more[]\n${include}\nendif::[]`, [CHAPTER]: '== More' });
    expect(titlesIn(index, CHAPTER)).toEqual(['1 h2 _more']);
    expect(titlesIn(index, CHAPTER, '== More of it\n\n=== Part')).toEqual(['1 h2 _more_of_it', '3 h3 _part']);
  });

  it('are said first without what their conditions need, while that is still to come', () => {
    const content = '== A\n\nifdef::x[]\n== B\nendif::[]\n';
    const { book } = projectOf({ [MAIN]: content });
    const steps = book.linesInSteps(MAIN, content);
    let first = steps.next();
    while (first.done !== true && first.value === undefined) first = steps.next();
    expect(first).toMatchObject({ done: false, value: { titles: [{ line: 1, madeId: null }], leftOut: new Set([4]) } });
    expect(inOneGo(steps).titles).toHaveLength(2);
  });
});

describe('links that lead nowhere', () => {
  test.each([
    ['the old id of a title with an apostrophe', "== What's new?\n\n<<_what_s_new>> <<_whats_new>>", ['_what_s_new']],
    ['a title that the document leaves out', 'See <<_in>>.\n\nifdef::x[]\n== In\nendif::[]', ['_in']],
    ['link and title under one condition', 'ifdef::x[]\n== In\n\nSee <<_in>>.\nendif::[]', []],
    ['a link that is left out to a title that is shown', 'ifdef::x[]\nSee <<_in>>.\nendif::[]\n\n== In', []],
    ['two conditions that nobody sets together', 'ifdef::x[]\nSee <<_in>>.\nendif::[]\n\nifndef::x[]\n== In\nendif::[]', ['_in']],
    ['a contents list the page has not', '= Doc\n\n<<toc>>', ['toc']],
    ['a contents list the page has', '= Doc\n:toc:\n\n<<toc>>\n\n== A', []],
    ['an id with a blank behind it', '[[a ]]Text <<a>>', []],
  ])('%s', (_, content, dead) => {
    expect(deadLinksIn(projectOf({ [MAIN]: content }))).toEqual(dead);
  });

  it('are looked for in the document with the file, and in a file outside it alone', () => {
    const index = projectOf({ [MAIN]: `== Main\n\n${include}`, [CHAPTER]: '<<_main>> <<_gone>>', 'other.adoc': '<<_main>>' });
    expect(deadLinksIn(index, CHAPTER)).toEqual(['_gone']);
    expect(deadLinksIn(index, 'other.adoc')).toEqual(['_main']);
  });
});

describe('what a cross reference can lead to', () => {
  const content = 'See <<_two>>.\n\n== One\n\nifdef::x[]\n<<_two>>\n\n== Two\nendif::[]\n\n[[here]]Text';

  it('are the names of the reading of its line', () => {
    const { book } = projectOf({ [MAIN]: content });
    expect(book.symbolsFor(MAIN, content, 1).map(({ name }) => name)).toEqual(['_one', 'here']);
    expect(book.symbolsFor(MAIN, content, 6).map(({ name }) => name).toSorted()).toEqual(['_one', '_two', 'here']);
  });

  test('of a line that the book does not take, to what the book shows', () => {
    const { book } = projectOf({ [MAIN]: `== Main\n\ninclude::c.adoc[tag=a]`, [CHAPTER]: '<<x>>\n// tag::a[]\n== In\n// end::a[]' }, { open: CHAPTER });
    expect(book.symbolsFor(CHAPTER, '<<x>>\n// tag::a[]\n== In\n// end::a[]', 1).map(({ name }) => name)).toEqual(['_main', '_in']);
  });

  it('stands on a line of a file', () => {
    const { book } = projectOf({ [MAIN]: `${content}\n\n${include}`, [CHAPTER]: 'text\n\n[[there]]Text' });
    const definitionOf = (target: string, line: number) => book.definitionOf(target, { file: MAIN, content: `${content}\n\n${include}`, line });
    expect(definitionOf('_two', 1)).toBeNull();
    expect(definitionOf('_two', 6)).toEqual({ file: MAIN, line: 8 });
    expect(definitionOf('there', 1)).toEqual({ file: CHAPTER, line: 3 });
  });
});

/** The titles of the whole book as one of its files lists them. */
const linesOf = (index: ProjectSymbolIndex, file: string, start?: ReadonlyMap<string, string>) =>
    index.book.outline(file, index.getContent(file) ?? '', start)?.map(({ level, title, sourcePath, sourceLine, isOpenFile }) => [level, title, sourcePath, sourceLine, isOpenFile]);

describe('the outline of the whole document', () => {
  const files = { [MAIN]: `= {name}\n:name: Guide\n\n${include}\n\nifdef::backend-pdf[]\n== Print\nendif::[]`, [CHAPTER]: '== *Start*\n\n[discrete]\n== Size\n\n|===\na|\n== Cell\n|===', 'other.adoc': '== Other' };

  it('has the sections of all files, as they are shown', () => {
    expect(linesOf(projectOf(files), CHAPTER)).toEqual([[0, 'Guide', MAIN, 1, false], [1, 'Start', CHAPTER, 1, true]]);
  });

  it('is another one for the PDF', () => {
    const index = projectOf(files);
    const start = new Map([['backend-pdf', ''], ['backend', 'pdf'], ['name', 'Manual']]);
    expect(linesOf(index, MAIN, start)?.map(([, title]) => title)).toEqual(['Guide', 'Start', 'Print']);
    expect(linesOf(index, MAIN)?.map(([, title]) => title)).toEqual(['Guide', 'Start']);
  });

  it('is none for a file that the document does not have', () => {
    expect(linesOf(projectOf(files), 'other.adoc')).toBeUndefined();
  });
});

describe('the levels that are written in a file', () => {
  it('are without the offset of the file that includes it', () => {
    const { book } = projectOf({ [MAIN]: 'include::c.adoc[leveloffset=+2]', [CHAPTER]: '== A\n\n:leveloffset: +1\n\n== B' });
    expect(book.withOwnLevels(CHAPTER, '== A\n\n:leveloffset: +1\n\n== B').titles.map(({ level }) => level)).toEqual([1, 2]);
  });
});
