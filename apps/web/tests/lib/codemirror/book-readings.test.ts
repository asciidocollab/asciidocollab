import { DocumentReadings } from '@asciidocollab/asciidoc-core';
import { inOneGo } from '@/lib/steps';
import { diagnosticsInSteps } from '@/lib/codemirror/asciidoc-diagnostics';
import { projectSymbolIndexInSteps, type IndexedProject, type ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import type { FileReading } from '@/lib/codemirror/file-reading';
import { projectOf } from './helpers/project-of';
import { valueAt } from './helpers/value-at';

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

describe('lines that an include does not take', () => {
  it('are what they are in the file by itself, in the order of the file', () => {
    const index = projectOf({ [MAIN]: 'include::c.adoc[tag=t]', [CHAPTER]: '{one}\n\n----\ncode\n----\n\n// tag::t[]\n{two}\n\n////\nnote\n////\n// end::t[]\n\n{three}\n' });
    const { uses, noProse } = readingOf(index, CHAPTER);
    expect([uses.map(({ name }) => name), [...noProse].toSorted((one, other) => one - other)]).toEqual([['one', 'two', 'three'], [3, 4, 5, 7, 10, 11, 12, 13]]);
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

  it.each([[MAIN, 2], [CHAPTER, 3], ['other.adoc', 1]])('are the same in the text that was indexed: %s', (file, count) => {
    const index = projectOf({ [MAIN]: '== Main\n\ninclude::c.adoc[tag=t]\n\nifdef::x[]\n== More\nendif::[]', [CHAPTER]: '== Not taken\n\n// tag::t[]\n== In\n\nifdef::x[]\n== Left out\nendif::[]\n// end::t[]', 'other.adoc': '== Other' });
    const indexed = inOneGo(index.book.linesAsIndexedInSteps(file));
    expect(indexed.titles).toHaveLength(count);
    expect(indexed).toEqual(readingOf(index, file));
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
    ['link and title under two conditions, which the project has all the same', 'ifdef::x[]\nSee <<_in>>.\nendif::[]\n\nifndef::x[]\n== In\nendif::[]', []],
    ['a contents list the page has not', '= Doc\n\n<<toc>>', ['toc']],
    ['a contents list the page has', '= Doc\n:toc:\n\n<<toc>>\n\n== A', []],
    ['an id with a blank behind it', '[[a ]]Text <<a>>', []],
    ['a link that is left out to an id that has an attribute, which some setting can leave empty', ':a: q\n\n[[{a}b]]Text\n\nifdef::x[]\n<<b>> <<c>>\nendif::[]', ['c']],
    ['a link that is shown to such an id', ':a: q\n\n[[{a}b]]Text <<b>>', ['b']],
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
const linesOf = (index: ProjectSymbolIndex, file: string, isInPdf?: boolean) =>
    index.book.outline(file, index.getContent(file) ?? '', isInPdf)?.map(({ level, title, sourcePath, sourceLine, isOpenFile }) => [level, title, sourcePath, sourceLine, isOpenFile]);

describe('the outline of the whole document', () => {
  const files = { [MAIN]: `= {name}\n:name: Guide\n\n${include}\n\nifdef::backend-pdf[]\n== Print\nendif::[]`, [CHAPTER]: '== *Start*\n\n[discrete]\n== Size\n\n|===\na|\n== Cell\n|===', 'other.adoc': '== Other' };

  it('has the sections of all files, as they are shown', () => {
    expect(linesOf(projectOf(files), CHAPTER)).toEqual([[0, 'Guide', MAIN, 1, false], [1, 'Start', CHAPTER, 1, true]]);
  });

  it('is another one for the PDF', () => {
    const index = projectOf(files);
    expect(linesOf(index, MAIN, true)?.map(([, title]) => title)).toEqual(['Guide', 'Start', 'Print']);
    expect(linesOf(index, MAIN)?.map(([, title]) => title)).toEqual(['Guide', 'Start']);
  });

  it.each([
    ['a title for it alone', '== Start\n\nifdef::backend-pdf[]\n== Print\nendif::[]', ['Guide', 'Start', 'Print', 'End']],
    ['a title that shows the format', '== Start for {backend}', ['Guide', 'Start for pdf', 'End']],
    ['a text for it alone', '== Start\n\nifdef::backend-pdf[]\nPrint\nendif::[]', ['Guide', 'Start', 'End']],
  ])('is another one for the PDF as soon as somebody has typed %s', (_, typed, titles) => {
    const { book } = projectOf({ [MAIN]: `= Guide\n\nifdef::backend-pdf[]\nText\nendif::[]\n\n${include}\n\n== End`, [CHAPTER]: '== Start' });
    expect(book.outline(CHAPTER, typed, true)?.map(({ title }) => title)).toEqual(titles);
    expect(book.outline(CHAPTER, '== Start', true)?.map(({ title }) => title)).toEqual(['Guide', 'Start', 'End']);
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

/** The files of the page and those of the PDF. */
const filesOf = (files: Record<string, string>, attributes?: Record<string, string>) => {
  const { page, pdf } = projectOf(files, { attributes }).book.filesByFormat;
  return { page: page.files, pdf: pdf.files };
};

describe('the files a document is made of', () => {
  it('are those of the page alone while one of these is still to come', () => {
    const { book } = projectOf({ [MAIN]: `${include}\n\nifdef::backend-pdf[]\ninclude::b.adoc[]\nendif::[]`, [CHAPTER]: null, 'b.adoc': 'For print.' });
    expect(inOneGo(book.filesInSteps((file) => file === CHAPTER)).files).toEqual([MAIN, CHAPTER]);
    expect(inOneGo(book.filesInSteps((file) => file === 'b.adoc')).files).toEqual([MAIN, CHAPTER, 'b.adoc']);
    expect(inOneGo(book.filesInSteps()).files).toEqual([MAIN, CHAPTER, 'b.adoc']);
  });

  it.each([
    ['named by an include', { [MAIN]: `= Title\n\n${include}`, [CHAPTER]: '== One' }, [CHAPTER]],
    ['named by an included file', { [MAIN]: include, [CHAPTER]: 'include::b.adoc[]', 'b.adoc': 'Leaf.' }, [CHAPTER, 'b.adoc']],
    ['still empty', { [MAIN]: include, [CHAPTER]: '' }, [CHAPTER]],
    ['with none of the lines the include asks for', { [MAIN]: 'include::c.adoc[tag=intro]', [CHAPTER]: 'Text.' }, [CHAPTER]],
    ['that nothing includes', { [MAIN]: 'Text.', 'other.adoc': '= Other' }, []],
  ])('has one %s', (_what, files, included) => {
    expect(filesOf(files)).toEqual({ page: [MAIN, ...included], pdf: [MAIN, ...included] });
  });

  it('are others in the PDF where a condition asks for it', () => {
    const files = {
      [MAIN]: 'ifdef::backend-html5[]\ninclude::web.adoc[]\nendif::[]\nifdef::backend-pdf[]\ninclude::print.adoc[]\nendif::[]\n',
      'web.adoc': 'Web.',
      'print.adoc': 'Print.',
    };
    expect(filesOf(files)).toEqual({ page: [MAIN, 'web.adoc'], pdf: [MAIN, 'print.adoc'] });
  });

  it('depend on the settings of the project', () => {
    const files = { [MAIN]: `ifeval::["{doctype}" == "book"]\n${include}\nendif::[]`, [CHAPTER]: 'Part.' };
    expect(filesOf(files)).toEqual({ page: [MAIN], pdf: [MAIN] });
    expect(filesOf(files, { doctype: 'book' })).toEqual({ page: [MAIN, CHAPTER], pdf: [MAIN, CHAPTER] });
  });

  test('takes a chapter that is only text in the PDF for a text, and one that is only shown as it is written not', () => {
    const { book } = projectOf({ [MAIN]: `${include}\n\n----\ninclude::d.adoc[]\n----\n`, [CHAPTER]: 'ifdef::backend-pdf[]\nFor print\nendif::[]\n', 'd.adoc': 'a' });
    expect(inOneGo(book.pdfInSteps()).verbatimPaths).toEqual(['d.adoc']);
    const inExample = { [MAIN]: `====\n${include}\n====\n`, [CHAPTER]: 'ifdef::backend-pdf[]\nFor print\nendif::[]\n' };
    expect(inOneGo(projectOf(inExample).book.pdfInSteps()).verbatimPaths).toEqual([]);
  });
});

/** The attribute that is called product where a line starts. */
const productAt = (files: Record<string, string>, file: string, line: number): unknown => {
  const { book } = projectOf(files);
  return valueAt(book, { file, content: files[file] }, line, 'product');
};

describe('what holds at a line', () => {
  const never = 'ifdef::a[]\nifndef::a[]\nx\nendif::[]\nendif::[]';

  test('is what the header or the file starts with where no condition can show the line', () => {
    expect(productAt({ [MAIN]: `:product: Lamp\n\nText\n\n:product: Desk\n\n${never}` }, MAIN, 9)).toBe('Lamp');
    expect(productAt({ [MAIN]: `:product: Lamp\n\n${include}`, [CHAPTER]: `:product: Desk\n\n${never}` }, CHAPTER, 5)).toBe('Lamp');
  });

  test('is an include only where the line is one that is read', () => {
    const { book } = projectOf({ [MAIN]: 'x' });
    const targetAt = (content: string, line: number): string | null => inOneGo(book.includeTargetInSteps({ file: MAIN, content }, line));
    expect([targetAt(':c: a\n\ninclude::{c}.adoc[]', 3), targetAt('////\ninclude::a.adoc[]\n////', 2), targetAt(never, 3)]).toEqual(['a.adoc', null, null]);
  });
});

/** What the image on the first line with one comes to, with its folder before it. */
const imageIn = (content: string, { files = {}, attributes }: { readonly files?: Record<string, string>; readonly attributes?: Record<string, string> } = {}): string => {
  const macro = /image::?([^[\n]*)\[/.exec(content);
  const [, target = ''] = macro ?? [];
  const { book } = projectOf({ ...files, [CHAPTER]: content }, { attributes });
  const image = inOneGo(book.imageInSteps({ file: CHAPTER, content }, { at: macro?.index ?? 0, target, isInline: macro?.[0].startsWith('image::') === false }));
  return `${image.folder}|${image.target}`;
};

describe('an image of the open file', () => {
  test.each([
    ['below an entry', ':imagesdir: a\n\nimage::p.png[]\n\n:imagesdir: b\n', 'a|p.png'],
    ['in a table cell with an entry of its own', '|===\na|\n:imagesdir: pics\n\nimage::p.png[]\n|===\n', 'pics|p.png'],
    ['with an attribute that holds the name of another', ':a: v{a}\n\nimage::r{a}.png[]\n', '|rv{a}.png'],
    ['with an attribute nobody sets', 'image::r{a}.png[]\n', '|r{a}.png'],
    ['in a text, below a text that sets the folder', 'One {set:imagesdir:late}\n\nSee image:p.png[].\n', 'late|p.png'],
    ['in a text below a line that a condition leaves out', 'ifdef::a[]\n:imagesdir: a\n\nimage::p.png[]\nendif::[]\n', 'a|p.png'],
    ['in a comment', ':imagesdir: a\n:x: 1\n\n// image::p{x}.png[]\n\n:imagesdir: b\n', 'a|p1.png'],
    ['of a text in a comment', ':imagesdir: a\n\n// See image:p.png[].\n', 'a|p.png'],
    ['right below a text', 'Text\n\n:imagesdir: a\n\nText\nimage::p.png[]\n', 'a|p.png'],
    ['in a listing below the header', '= T\n:imagesdir: a\n\n----\nimage::p.png[]\n----\n', 'a|p.png'],
  ])('%s', (_, content, image) => {
    expect(imageIn(content)).toBe(image);
  });

  test('has what the document sets above its file, or else the project', () => {
    const content = '----\nimage::p{x}.png[]\n----\n\nimage::p{x}.png[]\n';
    expect(imageIn(content, { files: { [MAIN]: `:imagesdir: a\n:x: 1\n\n${include}\n` } })).toBe('a|p1.png');
    expect(imageIn('image::p.png[]\n', { attributes: { imagesdir: 'proj' } })).toBe('proj|p.png');
  });

  test('is found where somebody is still writing it', () => {
    const content = ':imagesdir: a\n\n|===\n|One |See image:\n|===\n\n:imagesdir: b\n';
    const { book } = projectOf({ [MAIN]: content });
    expect(inOneGo(book.imageInSteps({ file: MAIN, content }, { at: content.indexOf('image:'), target: 'x', isInline: true }))).toEqual({ target: 'x', folder: 'a' });
  });
});

const chapter = (index: number): string => `:x: ${index}\n\n== Part\n\n${'Text\n\n'.repeat(20)}ifdef::draft[]\nDraft\n\nendif::[]\n\nimage::a{x}.png[]\n`;

/** One of them with a folder and an image written below. */
const withFolder = (key: string): string => `${chapter(50)}\n:imagesdir: p${key}\n\nimage::a`;

/** How many lines all readings have read together from which somebody has asked for uses. */
function linesReadBy(work: () => void): number {
  const asked = jest.spyOn(DocumentReadings.prototype, 'usesOfLinesInSteps');
  work();
  const readings = new Set(asked.mock.contexts);
  asked.mockRestore();
  return [...readings].reduce((sum, one) => sum + (one instanceof DocumentReadings ? one.linesRead : 0), 0);
}

/** In how many steps some work is done. */
function stepsOf(work: Generator): number {
  let steps = 0;
  while (work.next().done !== true) steps++;
  return steps;
}

/** For each step of some work, how often it looks into a text. */
function looksInSteps(work: Generator): number[] {
  const looks = jest.spyOn(RegExp.prototype, 'exec');
  const inSteps: number[] = [];
  for (let isDone = false; !isDone; looks.mockClear()) {
    isDone = work.next().done === true;
    inSteps.push(looks.mock.calls.length);
  }
  looks.mockRestore();
  return inSteps;
}

const inAll = (looks: readonly number[]): number => looks.reduce((sum, one) => sum + one, 0);

/** Work that takes one step. */
function* inOneStep(work: () => void): Generator<void, void> {
  yield;
  work();
}

/** The files of a project. */
const sourceOf = (files: Readonly<Record<string, string>>): IndexedProject => ({
  rootFileId: MAIN, getContent: (file) => files[file] ?? null, resolveInclude: (_from, target) => (target in files ? target : null), pathOf: (file) => file, renderOptions: new Map(),
});

describe('the work in a long book', () => {
  afterEach(() => jest.restoreAllMocks());

  const CHAPTERS = 100;
  const names = Array.from({ length: CHAPTERS }, (_, index) => `c${index}.adoc`);
  const book: Record<string, string> = {
    [MAIN]: `= Book\n\n${names.map((name) => `include::${name}[]\n\n`).join('')}`,
    ...Object.fromEntries(names.map((name, index) => [name, chapter(index)])),
  };

  test.each(['c0.adoc', 'c50.adoc', 'c99.adoc'])('for a picture somebody writes in %s is that for some lines around it', (file) => {
    const index = projectOf(book, { open: file });
    const type = (content: string): void => {
      expect(inOneGo(index.book.imageInSteps({ file, content }, { at: content.length, target: 'x', isInline: false }))).toEqual({ target: 'x', folder: '' });
    };
    type(`${book[file]}\n`);
    expect(linesReadBy(() => type(`${book[file]}\nimage::a`))).toBeLessThan(500);
  });

  test('for the folder of an image is that down to the end of its file, and all else still knows what is below', () => {
    const file = 'c50.adoc';
    const { book: made } = projectOf(book, { open: file });
    const folderWith = (key: string): string => inOneGo(made.imageInSteps({ file, content: withFolder(key) }, { at: withFolder(key).length - 8, target: 'a', isInline: false })).folder;
    expect(folderWith('')).toBe('p');
    expect(linesReadBy(() => folderWith('q'))).toBeLessThan(500);
    const usesWith = (key: string): void => void inOneGo(made.attributesInSteps({ file, content: `${chapter(50)}\n${key}` }));
    usesWith('A');
    folderWith('r');
    expect(linesReadBy(() => usesWith('An'))).toBeLessThan(500);
  });

  test('for the index is that for the document, where its conditions leave out nothing with a name', () => {
    const { book: made } = projectOf(book);
    const lines = Object.values(book).reduce((sum, text) => sum + text.split('\n').length, 0);
    expect(made.indexed.linesRead).toBeLessThan(1.1 * lines);
  });

  test('for the reason why a name has no value is that for each file that sets it, with a pause between them', () => {
    const files = Object.fromEntries(names.map((name, index) => [name, `ifdef::q${index}[]\n:own: 1\nendif::[]\n\n${chapter(index)}`]));
    const content = `${names.map((name) => `include::${name}[]\n\n`).join('')}{own}\n`;
    const index = projectOf({ [MAIN]: content, ...files });
    const before = index.book.indexed.linesRead;
    expect(stepsOf(diagnosticsInSteps(index, MAIN, content))).toBeGreaterThan(CHAPTERS);
    expect(index.book.indexed.linesRead - before).toBeLessThan(500);
  });

  test('for a folder in a long file is done in pieces', () => {
    const content = `${'Text\n\n'.repeat(10_000)}image::a`;
    const { book: made } = projectOf({ [MAIN]: content });
    expect(stepsOf(made.imageInSteps({ file: MAIN, content: `= T\n\n${content}` }, { at: content.length - 3, target: 'x', isInline: false }))).toBeGreaterThan(5);
  });

  test('for the pictures of a PDF is that for some lines around the changed one', () => {
    const index = projectOf(book, { open: 'c50.adoc' });
    const picturesWith = (content: string): number => inOneGo(index.book.pdfInSteps({ file: 'c50.adoc', content })).pictures.length;
    expect(picturesWith(`${chapter(50)}\nA`)).toBe(CHAPTERS);
    expect(linesReadBy(() => picturesWith(`${chapter(50)}\nAn`))).toBeLessThan(500);
  });

  test('for the first PDF is done in steps like those of the index', () => {
    const onlyInPdf = Object.fromEntries(Array.from({ length: 1000 }, (_, index) => [`c${index}.adoc`, `Text ${index}\n\nifdef::backend-pdf[]\nText {x}\nendif::[]\n`]));
    const files = { [MAIN]: `= Book\n\n${Object.keys(onlyInPdf).map((name) => `include::${name}[]\n\n`).join('')}`, ...onlyInPdf };
    const longest = Math.max(...looksInSteps(projectSymbolIndexInSteps(sourceOf(files))));
    const { book: made } = projectOf(files);
    const outline = looksInSteps(inOneStep(() => made.outline(MAIN, files[MAIN], true)));
    expect(inAll(outline)).toBeLessThan(longest / 4);
    const whole = looksInSteps(made.pdfInSteps());
    expect(Math.max(...whole)).toBeLessThan(1.2 * longest);
    expect(inAll(whole)).toBeGreaterThan(2 * longest);
    // With another text it goes on from there.
    const again = looksInSteps(made.pdfInSteps({ file: 'c50.adoc', content: 'Other text' }));
    expect(inAll(again)).toBeLessThan(inAll(whole) / 3);
  });

  test('for the theme of the PDF is that for the header alone', () => {
    const { book: made } = projectOf({ [MAIN]: `= Book\n:pdf-theme: corp\n\n${'Text\n\n'.repeat(5000)}ifdef::backend-pdf[]\nText\nendif::[]\n` });
    const looks = looksInSteps(inOneStep(() => expect(made.pdfHeader.get('pdf-theme')).toBe('corp')));
    expect(inAll(looks)).toBeLessThan(500);
  });

  test('for a file that is no AsciiDoc and includes another one is done in pieces', () => {
    const onlyIfAsked = Object.fromEntries(Array.from({ length: 300 }, (_, index) => [`c${index}.adoc`, `Text ${index}\n\nifdef::q${index}[]\n:x: 1\nendif::[]\n\nifdef::backend-pdf[]\nText {x}\nendif::[]\n`]));
    const files = { [MAIN]: `= Book\n\n${Object.keys(onlyIfAsked).map((name) => `include::${name}[]\n\n`).join('')}include::n0.md[]\n`, 'n0.md': 'include::n1.md[]\n', 'n1.md': 'include::n2.md[]\n', 'n2.md': 'Text\n', ...onlyIfAsked };
    const looks = looksInSteps(projectSymbolIndexInSteps(sourceOf(files)));
    expect(Math.max(...looks)).toBeLessThan(inAll(looks) / 10);
  });

  test('for files that are no AsciiDoc is that for each of them once, however often they include each other', () => {
    const notes = Array.from({ length: 40 }, (_, index) => `n${index}.md`);
    const all = notes.map((name) => `include::${name}[]\n`).join('\n');
    const read = jest.spyOn(DocumentReadings.prototype, 'readInSteps');
    const { book: made } = projectOf({ [MAIN]: `${include}\n\ninclude::n0.md[]\n`, [CHAPTER]: 'c', ...Object.fromEntries(notes.map((name) => [name, all])) });
    expect(new Set(made.filesByFormat.page.files)).toEqual(new Set([MAIN, CHAPTER, ...notes]));
    const readings = [...new Set(read.mock.contexts)];
    expect(readings.length).toBeLessThan(notes.length + 10);
    // Each has 80 lines, and none those of the others in it.
    expect(readings.reduce((sum, one) => sum + (one instanceof DocumentReadings ? one.linesRead : 0), 0)).toBeLessThan(100 * notes.length);
  });
});
