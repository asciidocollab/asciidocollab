import { DocumentReadings, placesOfTargets, type FoundUse } from '@asciidocollab/asciidoc-core';
import { ProjectIds, type ScannedDocument } from '../../../src/use-cases/content/project-ids';
import { openQuestion, type ProjectQuestion } from '../../../src/use-cases/content/project-question';
import { aboutNames } from './questions';
import { projectWith } from './project-with-files';

const IMAGES: ProjectQuestion = { uses: { isAsked: ({ kind }) => kind === 'image', placesIn: placesOfTargets(() => true, ['image::']), areImagesAsked: true } };

const ABOUT_A = aboutNames('a');

const nextTurn = async (): Promise<void> => {};

const open = (files: Readonly<Record<string, string | null>>, question: ProjectQuestion) => openQuestion(question, new Map(Object.entries(files)), 'book.adoc', nextTurn);

const documentOf = ([path, content]: readonly [string, string | null]): ScannedDocument => ({ fileId: path, path, content });

const linesOf = (uses: readonly FoundUse[]): number[] => uses.map(({ line }) => line);

/** A project that was asked for the attribute and the id `a`, and all documents that are read. */
function asked(files: Readonly<Record<string, string>>, others: Readonly<Record<string, string | null>> = {}, mainFile: string | null = 'book.adoc') {
  const project = new ProjectIds(Object.entries(files).map((file) => documentOf(file)), mainFile, new Map(), ABOUT_A, Object.entries(others).map((file) => documentOf(file)));
  const read = new Set<string>();
  const { readInSteps } = DocumentReadings.prototype;
  jest.spyOn(DocumentReadings.prototype, 'readInSteps').mockImplementation(function readAndCount(this: DocumentReadings, ...given) {
    read.add(this.options.file);
    return readInSteps.apply(this, given);
  });
  return { project, read };
}

describe('a question to a project', () => {
  it.each<[string, Record<string, string | null>, boolean]>([
    ['nothing sets it', { 'book.adoc': 'image::a.png[]\n', 'gone.adoc': null }, true],
    ['the top of the main file sets it', { 'book.adoc': '= T\n:imagesdir: x\n\ninclude::a.adoc[]\n', 'a.adoc': 'image::a.png[]\n' }, true],
    ['the main file sets it twice', { 'book.adoc': ':imagesdir: x\n\n:imagesdir: y\n' }, false],
    ['another file sets it', { 'book.adoc': 'Text\n', 'a.adoc': ':imagesdir: x\n' }, false],
    ['two files set it', { 'book.adoc': ':imagesdir: x\n', 'a.adoc': ':imagesdir: x\n' }, false],
    ['a condition stands above it', { 'book.adoc': 'ifdef::x[]\n:imagesdir: x\nendif::[]\n' }, false],
    ['another attribute is part of it', { 'book.adoc': ':imagesdir: {x}\n' }, false],
    ['a line of text sets it', { 'book.adoc': 'Text {set:imagesdir:x}\n' }, false],
  ])('takes images for looked for in one folder where %s: %j', async (_what, files, isOne) => {
    const { uses } = await open(files, IMAGES);
    expect(uses.haveImagesOneFolder).toBe(isOne);
  });

  it('has the places of each file', async () => {
    const { uses, ids } = await open({ 'book.adoc': 'See {a} <<a>>\n', 'b.adoc': '== A\n', 'c.adoc': 'a b\n' }, ABOUT_A);
    const files = ['book.adoc', 'b.adoc', 'c.adoc'];
    expect([uses.left, ids?.[0].left, ids?.[0].titles].map((left) => files.filter((file) => left?.has(file)))).toEqual([['book.adoc'], ['book.adoc'], ['b.adoc']]);
  });

  it('is about all ids where a file may ask for the old way to write things', async () => {
    const { uses, ids } = await open({ 'book.adoc': ':compat-mode:\n\n{a} <<a>>\n' }, ABOUT_A);
    expect([uses.left.has('book.adoc'), ids]).toEqual([true, null]);
  });

  it('has no place where nobody asks for uses or ids', async () => {
    const { uses, ids } = await open({ 'book.adoc': '{a}' }, {});
    expect([uses.left.areIn(() => true), uses.isAsked({ kind: 'reference', name: 'a' }), ids]).toEqual([false, false, []]);
  });
});

describe('what a project finds for a question', () => {
  afterEach(() => { jest.restoreAllMocks(); });

  it('is in the book, so that a chapter is read by itself only where a place is left', async () => {
    const { project, read } = asked({ 'book.adoc': 'include::a.adoc[]\n\ninclude::b.adoc[]\n', 'a.adoc': '{a} [[a]]Text\n', 'b.adoc': '{a}\n\n----\n{a} <<a>>\n----\n' });
    const [inA, idsInA] = [await project.usesIn('a.adoc'), await project.idsIn('a.adoc')];
    expect([linesOf(inA), idsInA.symbols.length, [...read]]).toEqual([[1], 1, ['book.adoc']]);
    const [inB, idsInB] = [await project.usesIn('b.adoc'), await project.idsIn('b.adoc')];
    expect([linesOf(inB), idsInB.references.length, [...read]]).toEqual([[1], 0, ['book.adoc', 'b.adoc']]);
  });

  it('is the same when somebody asks again', async () => {
    const { project } = asked({ 'a.adoc': '{a} <<a>>\n', 'b.adoc': 'Text\n' }, {}, null);
    const [uses, ids] = [await project.usesIn('a.adoc'), await project.idsIn('a.adoc')];
    expect([uses.length, ids.references.length]).toEqual([1, 1]);
    expect([await project.usesIn('a.adoc'), await project.idsIn('a.adoc')]).toEqual([uses, ids]);
    expect(await project.idsIn('b.adoc')).toEqual({ symbols: [], references: [] });
  });

  it('is also in a text file that a document includes', async () => {
    const { project, read } = asked({ 'book.adoc': 'Text\n', 'a.adoc': 'include::a.txt[] {b}\n\ninclude::a.txt[]\n', 'b.adoc': '{b}\n' }, { 'a.txt': '{a}\n' });
    for (const file of ['a.adoc', 'b.adoc']) expect(await project.usesIn(file)).toEqual([]);
    expect([...project.usesInOthers].map(([file, uses]) => [file, uses.length])).toEqual([['a.txt', 1]]);
    expect(read.has('b.adoc')).toBe(false);
  });

  it('says on which documents a change can be seen, also of those that were not read so far', async () => {
    const { project, read } = asked({ 'book.adoc': '{a}\n', 'a.adoc': 'include::b.adoc[]\n', 'b.adoc': 'Text\n', 'c.adoc': 'include::d.adoc[]\n', 'd.adoc': 'Text\n' });
    for (const { fileId } of project.documents) await project.usesIn(fileId);
    expect([...read]).toEqual(['book.adoc']);
    expect(await project.documentsWith(new Set())).toEqual([]);
    expect(await project.documentsWith(new Set(['b.adoc']))).toEqual(['a.adoc', 'b.adoc']);
    expect([...read]).toEqual(['book.adoc', 'a.adoc', 'c.adoc']);
    expect(await project.documentsWith(new Set(['book.adoc']))).toEqual(['book.adoc']);
  });
});

describe('a search that leaves nothing out', () => {
  it('renames in a file that another one includes with another level offset', async () => {
    // By itself the chapter has another header. What is found then in the file it includes is not taken from there.
    const project = await projectWith({ 'book.adoc': '= Book\n\ninclude::a.adoc[leveloffset=+1]\n', 'a.adoc': '= Chapter\n\ninclude::b.adoc[]\n\n[[x]]\n----\n<<a>>\n----\n', 'b.adoc': '[[a]]\nText\n\nifdef::x[]\n<<a>>\nendif::[]\n' });
    await project.rename('a', 'n');
    expect(await project.text('b.adoc')).toBe('[[n]]\nText\n\nifdef::x[]\n<<n>>\nendif::[]\n');
  });

  it('refuses the name of a title that has it only in another setting', async () => {
    const files = { 'book.adoc': ':idprefix:\n\nifdef::x[:t: begin]\nifndef::x[:t: start]\n\n== {t}\n', 'a.adoc': '[[start]]\nText\n\n<<start>>\n' };
    const project = await projectWith(files);
    expect(await project.rename('start', 'begin')).toMatchObject({ success: false, error: { message: expect.stringContaining('an anchor with that name already exists') } });
    expect(await project.text('a.adoc')).toBe(files['a.adoc']);
  });

  it.each([
    ['a condition of one line', ''],
    ['such a condition, and a cell includes another file', '|===\na|include::d.adoc[]\n|===\n\n'],
  ])('finds an id with the settings of the book in a file that is included in %s', async (_what, between) => {
    const project = await projectWith({ 'book.adoc': `:idprefix: x\n\n${between}ifdef::draft[include::c.adoc[]]\n`, 'c.adoc': '== Start\n\n<<xstart>>\n', 'd.adoc': 'Text\n' });
    expect(await project.usages('xstart')).toEqual(['c.adoc definition == Start', 'c.adoc xref <<xstart>>']);
  });

  it('follows an image in a file that a condition of one line includes', async () => {
    const project = await projectWith({ 'book.adoc': ':imagesdir: img\n\nifdef::draft[include::c.adoc[]]\n', 'c.adoc': 'image::p.png[]\n', 'img/p.png': 'x' });
    await project.move('img/p.png', 'img/q.png');
    expect(await project.text('c.adoc')).toBe('image::q.png[]\n');
  });

  it.each([
    ['below the mark at the top of a file', '\uFEFFStart\n-----\n', 'Start'],
    ['in front of another cell', 'ifdef::x[]\n|===\na|== Start a|x\n|===\nendif::[]\n', '== Start'],
    ['above a comment and its underline', 'ifdef::x[]\n|===\na|Start\n// c\n-----\n|===\nendif::[]\n', 'Start'],
  ])('finds the id of a title %s', async (_what, text, title) => {
    const project = await projectWith({ 'book.adoc': text });
    expect(await project.usages('_start')).toEqual([`book.adoc definition ${title}`]);
  });

  it('finds an anchor within the text of another one', async () => {
    const project = await projectWith({ 'book.adoc': 'a [[xstart,[[[start]]]]]\n\n<<start>>\n' });
    await project.rename('start', 'begin');
    expect(await project.text('book.adoc')).toBe('a [[xstart,[[[begin]]]]]\n\n<<begin>>\n');
  });

  it('finds a link that stands within what is the text of another one if an attribute ends that', async () => {
    const project = await projectWith({ 'book.adoc': 'ifdef::draft[:end: >>]\n\nSee <<other,Text{end} <<start>>\n' });
    expect(await project.usages('start')).toEqual(['book.adoc xref <<start>>']);
  });

  it('follows an image that only the text of a passthrough shows in one setting, whose folder is another one there', async () => {
    const project = await projectWith({ 'book.adoc': 'ifdef::x[]\n:imagesdir: x\nendif::[]\n\nimage::a.png[]\n\n----\nimage::a.png[]\n----\n', 'x/a.png': 'x' });
    await project.move('x/a.png', 'x/b.png');
    expect(await project.text('book.adoc')).toContain('image::b.png[]');
  });

  it('follows targets that are written with characters by number', async () => {
    const project = await projectWith({ 'book.adoc': 'include::my%20part.adoc[]\n\nxref:my%20part.adoc#a[]\n\nimage::pic.png[]\n', 'my part.adoc': '[[a]]\nText\n', 'pic.png': 'x' });
    await project.move('my part.adoc', 'sub/part.adoc');
    expect(await project.text('book.adoc')).toBe('include::sub/part.adoc[]\n\nxref:sub/part.adoc#a[]\n\nimage::pic.png[]\n');
  });
});
