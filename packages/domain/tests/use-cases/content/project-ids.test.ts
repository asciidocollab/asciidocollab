import type { DocumentPart } from '@asciidocollab/asciidoc-core';
import { ProjectIds, type ScannedDocument } from '../../../src/use-cases/content/project-ids';
import { ABOUT_USES } from './questions';

const document = (path: string, content: string | null): ScannedDocument => ({ fileId: path.split('/').at(-1) ?? '', path, content });

/** A project with a main file and others, each named by the last part of its path. */
const projectOf = (files: Record<string, string>, { main = 'main.adoc' as string | null, options = {}, others = {} as Record<string, string | null> } = {}): ProjectIds => new ProjectIds(
  Object.entries(files).map(([path, content]) => document(path, content)), main, new Map(Object.entries(options)), ABOUT_USES, Object.entries(others).map(([path, content]) => document(path, content)),
);

/** A project without a main file, of which few lines may be read. */
const smallLimitOf = (files: Record<string, string>): ProjectIds => projectOf(files, { main: null }).withTexts(new Map(), 4000);

/** The folders in which the images of a file are looked for on the page. */
async function foldersIn(project: ProjectIds, file: string): Promise<unknown[]> {
  const uses = await project.usesIn(file);
  return uses.flatMap(({ kind, folders }) => (kind === 'image' ? [[...(folders?.html ?? [])]] : []));
}

const IMAGE = 'image::a.png[]\n';

/** Of each use in a file what it is, and whether its folder is unsure. */
async function unsureIn(project: ProjectIds, file: string): Promise<unknown[]> {
  const uses = await project.usesIn(file);
  return uses.map(({ kind, isUnsure }) => [kind, isUnsure]);
}

describe('what a file of a project uses', () => {
  it.each([
    ['nothing of another file without a main file', { 'main.adoc': ':imagesdir: one\ninclude::child.adoc[]\n', 'child.adoc': IMAGE }, null, ['']],
    ['nothing of another file where the main file is gone', { 'child.adoc': IMAGE }, 'main.adoc', ['']],
    ['what the main file sets above the include', { 'main.adoc': ':imagesdir: one\ninclude::child.adoc[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['one']],
    ['nothing of a file that shows it in a listing as a sample', { 'main.adoc': ':imagesdir: one\n\n----\ninclude::child.adoc[]\n----\n', 'child.adoc': IMAGE }, 'main.adoc', ['']],
    ['what a main file in its folder sets', { 'book/main.adoc': ':imagesdir: one\ninclude::child.adoc[]\n', 'book/child.adoc': IMAGE }, 'main.adoc', ['one']],
    ['what stands above an include that the preview opens for `stem`', { 'main.adoc': ':imagesdir: one\nifdef::stem[]\ninclude::child.adoc[]\nendif::[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['one']],
    ['what stands above an include that the preview opens for `showtitle`', { 'main.adoc': ':imagesdir: one\nifdef::showtitle[]\ninclude::child.adoc[]\nendif::[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['one']],
    ['nothing of a file that includes one outside of the project', { 'main.adoc': ':imagesdir: one\ninclude::../child.adoc[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['']],
    ['nothing of a file that includes another one', { 'main.adoc': ':imagesdir: one\ninclude::nowhere.adoc[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['']],
    ['nothing of a file that includes a page of the web', { 'main.adoc': ':imagesdir: one\ninclude::https://a.org/child.adoc[]\n', 'child.adoc': IMAGE }, 'main.adoc', ['']],
  ])('has the values of %s', async (_what, files, main, folders) => {
    expect(await foldersIn(projectOf(files, { main }), 'child.adoc')).toEqual([folders]);
  });

  it('is found in the book and in the file by itself, each place once', async () => {
    const project = projectOf({ 'main.adoc': 'ifdef::x[]\ninclude::child.adoc[tag=a]\nendif::[]\n', 'child.adoc': '// tag::a[]\n{a}\n// end::a[]\n\n{b}\n' });
    const uses = await project.usesIn('child.adoc');
    expect(uses.map(({ name, line }) => [name, line])).toEqual([['a', 2], ['b', 5]]);
  });

  it('has the folder of the file by itself for an image that no reading of the book shows', async () => {
    const project = projectOf({ 'main.adoc': ':imagesdir: one\n\n----\ninclude::child.adoc[]\n----\n\ninclude::child.adoc[tag=a]\n', 'child.adoc': `:imagesdir: two\n\n${IMAGE}\n// tag::a[]\n${IMAGE}// end::a[]\n` });
    expect(await foldersIn(project, 'child.adoc')).toEqual([['two'], ['one']]);
  });

  it('is nothing for a file without any mark of a use', async () => {
    expect(await projectOf({ 'main.adoc': 'x\n', 'child.adoc': 'Plain text.\n' }).usesIn('child.adoc')).toEqual([]);
    expect(await projectOf({ 'main.adoc': 'x\n' }).usesIn('gone.adoc')).toEqual([]);
  });

  it('is told apart by the files that are no documents, where one of these includes them', async () => {
    const project = projectOf({ 'main.adoc': '[subs=attributes]\n----\ninclude::a.txt[]\n----\n', 'child.adoc': 'include::b.txt[]\n' }, { others: { 'a.txt': '{a}\n', 'b.txt': '{b}\n', 'c.txt': null } });
    for (const { fileId } of project.documents) await project.usesIn(fileId);
    expect([...project.usesInOthers].map(([file, uses]) => [file, uses.map(({ name }) => name)])).toEqual([['a.txt', ['a']], ['b.txt', ['b']]]);
  });
});

describe('a file whose includes are left out, as too much was read', () => {
  const LONG = '//\n'.repeat(99);
  const INCLUDES = 'include::long.adoc[]\n\n'.repeat(11);
  /** Files that take all that may be read. */
  const MANY = Object.fromEntries(['a.adoc', 'a1.adoc', 'a2.adoc', 'a3.adoc'].map((name) => [name, INCLUDES]));

  const readAll = async (project: ProjectIds): Promise<void> => {
    for (const name of Object.keys(MANY)) await project.usesIn(name);
  };

  it('is read alone, and does not know the folder of an image below an include', async () => {
    const project = smallLimitOf({ ...MANY, 'b.adoc': `{x}\n\n${IMAGE}\ninclude::long.adoc[]\n\n${IMAGE}`, 'c.adoc': IMAGE, 'long.adoc': LONG });
    await readAll(project);
    expect(project.isComplete).toBe(true);
    expect(await unsureIn(project, 'b.adoc')).toEqual([['reference', undefined], ['image', undefined], ['include', undefined], ['image', true]]);
    expect(project.isComplete).toBe(false);
    expect(await unsureIn(project, 'c.adoc')).toEqual([['image', undefined]]);
  });

  it('keeps what was read of it before', async () => {
    const project = smallLimitOf({ ...MANY, 'long.adoc': LONG });
    await readAll(project);
    await project.idsIn('a.adoc');
    expect(project.isComplete).toBe(true);
  });

  it('counts for itself with another text', async () => {
    const project = smallLimitOf({ ...MANY, 'b.adoc': '', 'c.adoc': `include::long.adoc[]\n\n${IMAGE}`, 'long.adoc': LONG });
    await readAll(project);
    const other = project.with('b.adoc', `include::long.adoc[]\n\n${IMAGE}`);
    expect(await unsureIn(other, 'b.adoc')).toEqual([['include', undefined], ['image', undefined]]);
    expect(other.isComplete).toBe(true);
    await readAll(other);
    await other.idsIn('b.adoc');
    expect(await unsureIn(other, 'c.adoc')).toEqual([['include', undefined], ['image', true]]);
    expect(other.with('b.adoc', `include::long.adoc[]\n\n${IMAGE}`)).toBe(other);
  });
});

describe('a file that is too long to read', () => {
  it('has no uses and ids, neither by itself nor where others include it, and the project says so', async () => {
    const project = projectOf({ 'main.adoc': 'include::long.adoc[]\n\n{x}\n', 'long.adoc': `[[a]]\n${'{x}\n'.repeat(625_001)}` });
    expect(await project.usesIn('long.adoc')).toEqual([]);
    expect(await project.idsIn('long.adoc')).toMatchObject({ symbols: [], references: [] });
    expect(await project.usesIn('main.adoc')).toMatchObject([{ kind: 'include' }, { kind: 'reference' }]);
    expect(project.isComplete).toBe(false);
    expect(projectOf({ 'main.adoc': 'x' }).isComplete).toBe(true);
  });

  it('matters only where an include asks for it, unless it is a document', async () => {
    const long = '{'.repeat(1_250_001);
    const [apart, included] = ['{x}\n', 'include::log.csv[]\n'].map((main) => projectOf({ 'main.adoc': main }, { others: { 'log.csv': long } }));
    await apart.usesIn('main.adoc');
    await included.usesIn('main.adoc');
    expect([apart, included].map(({ isComplete, unread }) => [isComplete, [...unread]])).toEqual([[true, []], [false, ['log.csv']]]);
    expect(included.with('main.adoc', '{x}\n').isComplete).toBe(false);
  });
});

/** Keeps all of a page. */
const whole = (part: DocumentPart): DocumentPart => part;

describe('the page of a file', () => {
  it('is that of the book for the main file, and has what the project sets for one by itself', async () => {
    const project = projectOf({ 'main.adoc': ':a: 1\n\ninclude::child.adoc[]\n', 'child.adoc': '{a}\n', 'other.adoc': '{a}\n' }, { options: { a: '2' } });
    const [book, other] = [await project.pageOf('main.adoc', 'html', whole), await project.pageOf('other.adoc', 'html', whole)];
    expect([...book.reading.lines.keys()]).toEqual(['main.adoc', 'child.adoc']);
    expect([book, other].map(({ reading }) => reading.markup.flatMap(({ uses = [] }) => uses.map(({ value }) => value)))).toEqual([['1'], ['2']]);
  });

  it('is kept only as far as somebody wants it, and not at all by the project', async () => {
    const project = projectOf({ 'main.adoc': 'a\n' });
    const { reading } = await project.pageOf('main.adoc', 'html', (part) => ({ ...part, markup: [] }));
    expect(reading.markup).toEqual([]);
    const again = await project.pageOf('main.adoc', 'html', whole);
    expect(again.reading.markup).toHaveLength(1);
  });

  it('is not complete once the project has read too much for another one', async () => {
    const project = projectOf({ 'main.adoc': 'a\nb\n' }).withTexts(new Map(), 2);
    await project.pageOf('main.adoc', 'html', whole);
    expect(project.isComplete).toBe(true);
    await project.pageOf('main.adoc', 'pdf', whole);
    expect(project.isComplete).toBe(false);
  });

  it('takes the conditions of the PDF where that is asked for', async () => {
    const project = projectOf({ 'main.adoc': 'ifdef::backend-pdf[]\n{a}\nendif::[]\n', 'child.adoc': 'ifdef::backend-html5[]\n{a}\nendif::[]\n' });
    const uses = async (file: string, render: 'html' | 'pdf'): Promise<number> => {
      const { reading } = await project.pageOf(file, render, whole);
      return reading.markup.length;
    };
    expect([await uses('main.adoc', 'html'), await uses('main.adoc', 'pdf'), await uses('child.adoc', 'html'), await uses('child.adoc', 'pdf')]).toEqual([0, 1, 1, 0]);
  });
});

describe('a project that lets go of what was read', () => {
  it('reads again what is asked for next', async () => {
    const project = projectOf({ 'main.adoc': ':a: 1\n\ninclude::child.adoc[]\n', 'child.adoc': '{a}\n' });
    const before = await project.usesIn('child.adoc');
    project.letGo();
    expect(await project.usesIn('child.adoc')).toEqual(before);
    expect(before).toMatchObject([{ kind: 'reference', name: 'a', value: '1' }]);
  });
});

describe('the documents on which a change can be seen', () => {
  const FILES = { 'main.adoc': 'include::a.adoc[]\n', 'a.adoc': '{x}\n', 'alone.adoc': 'include::b.adoc[]\n\n{x}\n', 'b.adoc': '{x}\n', 'other.adoc': '{x}\n' };

  it.each([
    [['a.adoc'], ['main.adoc']],
    [['main.adoc'], ['main.adoc']],
    [['b.adoc'], ['alone.adoc', 'b.adoc']],
    [['a.adoc', 'other.adoc'], ['main.adoc', 'other.adoc']],
    [[], []],
  ])('of %j are %j', async (changed, documents) => {
    const project = projectOf(FILES);
    for (const { fileId } of project.documents) await project.usesIn(fileId);
    expect(await project.documentsWith(new Set(changed))).toEqual(documents);
  });

  it('are the files alone without a main file', async () => {
    const project = projectOf(FILES, { main: null });
    for (const { fileId } of project.documents) await project.usesIn(fileId);
    expect(await project.documentsWith(new Set(['a.adoc']))).toEqual(['main.adoc', 'a.adoc']);
  });
});
