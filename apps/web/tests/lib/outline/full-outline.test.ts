import { EditorState } from '@codemirror/state';
import { asciidocOutline, outlineOfOpenFile, type SectionOutlineEntry } from '@/lib/codemirror/asciidoc-outline';
import { projectIndexFacet } from '@/lib/codemirror/document-reading';
import { projectOf } from '../codemirror/helpers/project-of';
import { workInOneGo } from '../../helpers/work-in-one-go';

workInOneGo();

/** The outline of the whole document (the first file is the main one), as an open file lists it. */
function fullOutline(files: Record<string, string>, open = Object.keys(files)[0], attributes: Record<string, string> = {}): SectionOutlineEntry[] | null {
  return projectOf(files, { open, attributes }).book.outline(open, files[open]);
}

/** The outline of the open file alone. */
function currentOutline(files: Record<string, string>, open = Object.keys(files)[0], attributes: Record<string, string> = {}): SectionOutlineEntry[] | null {
  const index = projectOf(files, { open, attributes });
  return outlineOfOpenFile(EditorState.create({ doc: files[open], extensions: [projectIndexFacet.of(() => index), asciidocOutline] })) ?? null;
}

const OUTLINES = [['full', fullOutline], ['current', currentOutline]] as const;
const inShort = (entries: SectionOutlineEntry[] | null) => entries?.map(({ title, level }) => [title, level]);
const titlesIn = (entries: SectionOutlineEntry[] | null) => entries?.map(({ title }) => title);

describe('the outline of the whole document', () => {
  test('is none for an open file the document does not have, so that the one of the file is shown', () => {
    expect(fullOutline({ 'main.adoc': '= Title\n\n== Section\n', 'other.adoc': '== Other\n' }, 'other.adoc')).toBeNull();
    expect(titlesIn(currentOutline({ 'main.adoc': '= Title\n\n== Section\n', 'other.adoc': '== Other\n' }, 'other.adoc'))).toEqual(['Other']);
  });

  test('has the titles in the order they are read, each with the file and line it stands on', () => {
    // A line above the title in the file, so that its number there is another one than in the whole document.
    const files = { 'main.adoc': '= Book\n\ninclude::ch.adoc[]\n\n== After\n', 'ch.adoc': 'First line\n\n== Chapter\n' };
    const entries = fullOutline(files, 'ch.adoc');
    expect(entries?.map(({ title, sourceFileId, sourcePath, sourceLine, isOpenFile }) => ({ title, sourceFileId, sourcePath, sourceLine, isOpenFile }))).toEqual([
      { title: 'Book', sourceFileId: 'main.adoc', sourcePath: 'main.adoc', sourceLine: 1, isOpenFile: false },
      { title: 'Chapter', sourceFileId: 'ch.adoc', sourcePath: 'ch.adoc', sourceLine: 3, isOpenFile: true },
      { title: 'After', sourceFileId: 'main.adoc', sourcePath: 'main.adoc', sourceLine: 5, isOpenFile: false },
    ]);
  });

  test.each([
    ['is still empty', 'include::part.adoc[]', ''],
    ['holds nothing but another include', 'include::part.adoc[]', 'include::text.adoc[]\n'],
    ['has none of the lines the main file asks for', 'include::part.adoc[tag=intro]', 'Text.\n'],
  ])('is there also where the open file %s', (_what, directive, part) => {
    expect(titlesIn(fullOutline({ 'main.adoc': `= Doc\n\n${directive}\n\n== Last\n`, 'part.adoc': part, 'text.adoc': 'Text.\n' }, 'part.adoc'))).toEqual(['Doc', 'Last']);
  });

  test('goes on below an include that leads nowhere', () => {
    expect(titlesIn(fullOutline({ 'main.adoc': '= Title\n\ninclude::missing.adoc[]\n\n== After\n' }))).toEqual(['Title', 'After']);
  });

  test('ends where files include each other', () => {
    expect(titlesIn(fullOutline({ 'a.adoc': '== A\n\ninclude::b.adoc[]\n', 'b.adoc': '== B\n\ninclude::a.adoc[]\n' }))).toEqual(['A', 'B']);
  });

  test('starts from the level offset of the project, to which it returns below an included file', () => {
    const files = { 'main.adoc': '== Before\n\ninclude::ch.adoc[leveloffset=+1]\n\n== After\n', 'ch.adoc': '== Chapter\n' };
    expect(inShort(fullOutline(files, 'main.adoc', { leveloffset: '1' }))).toEqual([['Before', 2], ['Chapter', 3], ['After', 2]]);
  });

  test.each([
    ['shows a chapter that a condition the preview meets includes', 'ifdef::backend-html5[]', ['Doc', 'Chapter']],
    ['leaves out a chapter that a condition the preview does not meet includes', 'ifndef::backend-html5[]', ['Doc']],
  ])('%s', (_case, opener, titles) => {
    expect(titlesIn(fullOutline({ 'main.adoc': `= Doc\n\n${opener}\ninclude::chapter.adoc[]\nendif::[]\n`, 'chapter.adoc': '== Chapter\n' }))).toEqual(titles);
  });

  test.each([
    ['= Book\nAna Rita\ninclude::ch.adoc[leveloffset=+1]\n', '= Chapter\n\n== Sub\n', [['Book', 0], ['Chapter', 1], ['Sub', 2]]],
    ['= Book\nAna Rita\nv1.0\ninclude::ch.adoc[]\n', '== Chapter\n', [['Book', 0], ['Chapter', 1]]],
    ['= Book\n\nText\ninclude::ch.adoc[]\n\n== After\n', '\n:leveloffset: +1\n', [['Book', 0], ['After', 2]]],
  ])('levels what an include brings right under the header or a paragraph, in %j', (main, chapter, expected) => {
    expect(inShort(fullOutline({ 'main.adoc': main, 'ch.adoc': chapter }))).toEqual(expected);
  });
});

describe('the outline of a file that is included', () => {
  test('sets what the header does where the file goes on with the header of the one above it', () => {
    const files = { 'main.adoc': '= Guide\ninclude::h.adoc[]\n', 'h.adoc': 'Jane Doe <jane@x.org>\n:flag: 1\n\nifdef::flag[]\n== With {flag}\nendif::[]\n' };
    expect(titlesIn(currentOutline(files, 'h.adoc'))).toEqual(['With 1']);
  });

  test('has the region of the document type the file inherits, and not the one of another type', () => {
    const files = { 'main.adoc': '= Book\n:doctype: book\n\ninclude::ch.adoc[]\n', 'ch.adoc': 'ifdef::doctype-book[]\n== Part\nendif::[]\n\nifdef::doctype-article[]\n== Intro\nendif::[]\n' };
    expect(titlesIn(currentOutline(files, 'ch.adoc'))).toEqual(['Part']);
  });
});

describe.each(OUTLINES)('the titles of the %s outline', (_which, outlineOf) => {
  test.each<[string, string, string[]]>([
    ['takes an attribute that is set above it', '= Book\n:productName: Acme\n\n== {productName} Guide\n', ['Book', 'Acme Guide']],
    ['no longer takes one that is unset', '= Doc\n:product: Acme\n\n== {product} One\n\n:product!:\n\n== {product} Two\n', ['Doc', 'Acme One', '{product} Two']],
    ['takes one without a value as empty', '= Doc\n:draft:\n\n== {draft}Notes\n', ['Doc', 'Notes']],
    ['takes none from the middle of a paragraph', 'Text\n:product: Bar\n\n== About {product}\n\n:product: Foo\n\nText\n:product: Bar\n\n== More about {product}\n', ['About {product}', 'More about Foo']],
    ['takes one that a conditional on one line sets', 'ifndef::product[:product: Foo]\nifndef::product[:product: Bar]\n\n== About {product}\n\nifdef::product[:product: Baz]\n\n== More about {product}\n', ['About Foo', 'More about Baz']],
    ['is left out with its condition', 'ifdef::never[]\n== Hidden\nendif::[]\n\n== Visible\n', ['Visible']],
    ['is one with a line below it, and that line opens no listing', 'Three\n-----\n\n:name: Tide\n\n## The {name}\n', ['Three', 'The Tide']],
    ['takes what is set below one of two lines right under a section title', '== A\nTitle\n-----\n:name: x\n\n== In {name}\n', ['A', 'Title', 'In x']],
    ['is there below a comment that holds a condition', '[comment]\n--\nifdef::nope[]\n--\n\nendif::[]\n\n== After\n', ['After']],
    ['is there below a listing that is opened once for each output', '= Doc\n\n:v: 1\n\nifdef::backend-pdf[]\n[source]\n----\nendif::[]\nifndef::backend-pdf[]\n[source,ruby]\n----\nendif::[]\n:v: code\n----\n\n== A {v}\n\n:v: 2\n\n== B {v}\n', ['Doc', 'A 1', 'B 2']],
    ['is there without the condition that keeps it on one line', '= Doc\n:draft:\n:v: 2\n\nifdef::draft[== Draft {v}]\n\nText\n\nifndef::draft[== Released]\n\nifdef::nope[]\nifdef::draft[== Skipped]\nendif::[]\n', ['Doc', 'Draft 2']],
  ])('a title %s', (_case, text, titles) => {
    expect(titlesIn(outlineOf({ 'main.adoc': text }))).toEqual(titles);
  });

  test.each([
    ['a Markdown code block', '```adoc\n:v: 2\n```'],
    ['an open block styled as a comment', '[comment]\n--\n:v: 2\n--'],
    ['a paragraph styled as a comment', '[comment]\nNote\n:v: 2'],
    ['a listing', '----\n:v: 2\n----'],
  ])('a title takes no attribute from %s', (_which, block) => {
    expect(titlesIn(outlineOf({ 'main.adoc': `= Doc\n\n:v: 1\n\n${block}\n\n== A {v}\n` }))).toEqual(['Doc', 'A 1']);
  });

  test.each([
    ['the preview meets', 'ifdef::backend-html5[]', {}],
    ['formulas meet', 'ifdef::stem[]', {}],
    ['an option of the project meets', 'ifeval::["{doctype}" == "book"]', { doctype: 'book' }],
  ])('a :leveloffset: below a condition %s moves the titles below it', (_case, opener, attributes: Record<string, string>) => {
    const files = { 'main.adoc': `= Doc\n\n${opener}\n:leveloffset: +1\n\n== Inside\nendif::[]\n\n== After\n` };
    expect(inShort(outlineOf(files, 'main.adoc', attributes))).toEqual([['Doc', 0], ['Inside', 2], ['After', 2]]);
  });

  test.each([
    ['nothing meets moves none', 'ifdef::print-only[]', '', 1],
    ['the file meets only further down moves them', 'ifndef::draft[]', ':draft:\n', 2],
  ])('a :leveloffset: below a condition that %s', (_case, opener, below, level) => {
    expect(inShort(outlineOf({ 'main.adoc': `= Doc\n\n${opener}\n:leveloffset: +1\nendif::[]\n\n== After\n\n${below}` }))).toEqual([['Doc', 0], ['After', level]]);
  });
});
