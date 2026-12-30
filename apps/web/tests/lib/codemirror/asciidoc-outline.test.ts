import { EditorState } from '@codemirror/state';
import { asciidocOutline, outlineOfOpenFile, type SectionOutlineEntry } from '@/lib/codemirror/asciidoc-outline';
import { projectIndexFacet, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { projectOf } from './helpers/project-of';
import { workInOneGo } from '../../helpers/work-in-one-go';

workInOneGo();

const NO_INDEX = (): ProjectSymbolIndex | null => null;

const makeEditorState = (documentContent: string, index = NO_INDEX): EditorState =>
  EditorState.create({ doc: documentContent, extensions: [projectIndexFacet.of(index), asciidocOutline] });

/** The outline of a state that has one. */
function outlineIn(state: EditorState): SectionOutlineEntry[] {
  const outline = outlineOfOpenFile(state);
  if (outline === undefined) throw new Error('no outline');
  return outline;
}

const getOutline = (documentContent: string): SectionOutlineEntry[] => outlineIn(makeEditorState(documentContent));

/** The outline of a file in a project with some settings, or in a book around it. */
function outlineOf(files: Record<string, string>, open: string, attributes: Record<string, string> = {}): SectionOutlineEntry[] {
  const index = projectOf(files, { open, attributes });
  return outlineIn(makeEditorState(files[open], () => index));
}

describe('asciidoc-outline StateField', () => {
  test('extracts correct level, title text, and line number for levels 1–5', () => {
    const documentContent = [
      '= Document Title',
      '',
      '== Level 1 Heading',
      '',
      '=== Level 2 Heading',
      '',
      '==== Level 3 Heading',
      '',
      '===== Level 4 Heading',
      '',
      '====== Level 5 Heading',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    expect(outline.length).toBeGreaterThanOrEqual(5);

    const levels = outline.map((entry) => entry.level);
    expect(levels).toContain(1);
    expect(levels).toContain(2);
    expect(levels).toContain(3);
    expect(levels).toContain(4);
    expect(levels).toContain(5);

    const heading1 = outline.find((entry) => entry.level === 1);
    expect(heading1?.title).toContain('Level 1 Heading');
  });

  test('returns empty array for a document with no headings', () => {
    const documentContent = 'Just some regular paragraph text.\nNo headings here.\n';
    const outline = getOutline(documentContent);
    expect(outline).toEqual([]);
  });

  test('handles headings that immediately follow delimited blocks', () => {
    const documentContent = [
      '----',
      'code block',
      '----',
      '',
      '== After Code Block',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    expect(outline.length).toBeGreaterThan(0);
    expect(outline[0].title).toContain('After Code Block');
  });

  test('StateField updates when a heading is added in a CM6 transaction', () => {
    const initial = 'Some text\n';
    let state = makeEditorState(initial);
    expect(outlineIn(state)).toEqual([]);

    state = state.update({
      changes: { from: state.doc.length, insert: '\n== New Heading\n' },
    }).state;

    const updated = outlineIn(state);
    expect(updated.length).toBeGreaterThan(0);
    expect(updated[0].title).toContain('New Heading');
  });

  test('StateField updates when a heading is removed', () => {
    const initial = '== A Heading\n\nSome text\n';
    let state = makeEditorState(initial);
    expect(outlineIn(state).length).toBeGreaterThan(0);

    const headingLine = state.doc.line(1);
    state = state.update({
      changes: { from: headingLine.from, to: headingLine.to + 1, insert: '' },
    }).state;

    expect(outlineIn(state)).toEqual([]);
  });

  test('StateField is preserved across a selection-only (no-doc-change) transaction', () => {
    const state = makeEditorState('== A Heading\n\nSome text\n');
    const before = outlineIn(state);
    const after = outlineIn(state.update({ selection: { anchor: 1 } }).state);
    // No doc change → the same outline reference is kept.
    expect(after).toBe(before);
  });

  test('excludes a heading preceded by a [discrete] attribute line', () => {
    const documentContent = [
      '== Real Section',
      '',
      '[discrete]',
      '== Discrete Heading',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    const titles = outline.map((entry) => entry.title);
    expect(titles).toContain('Real Section');
    expect(titles).not.toContain('Discrete Heading');
  });

  test('excludes a heading preceded by a [float] attribute line', () => {
    const documentContent = [
      '== Real Section',
      '',
      '[float]',
      '== Floating Heading',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    const titles = outline.map((entry) => entry.title);
    expect(titles).toContain('Real Section');
    expect(titles).not.toContain('Floating Heading');
  });

  test('keeps a heading whose previous line is an unrelated attribute (not discrete/float)', () => {
    const documentContent = [
      '[.lead]',
      '== Lead Heading',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    const titles = outline.map((entry) => entry.title);
    expect(titles).toContain('Lead Heading');
  });

  test('excludes a 7-equals line — beyond the max section level, it is not a heading', () => {
    // 7 leading equals is not a valid section marker (max is 6 = level 5), so it is body text.
    const outline = getOutline('======= Deep Heading\n');
    expect(outline).toEqual([]);
  });

  test('shifts the outline level by an in-document :leveloffset:', () => {
    const documentContent = [
      '== Section Foo',
      '',
      ':leveloffset: +1',
      '',
      '=== Section 2',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    // `== Section Foo` is level 1; `=== Section 2` is raw level 2 + offset 1 ⇒ level 3 (not 2).
    expect(outline).toEqual([
      expect.objectContaining({ title: 'Section Foo', level: 1 }),
      expect.objectContaining({ title: 'Section 2', level: 3 }),
    ]);
  });

  test('an offset that an included file leaves behind shifts the titles below the include', () => {
    // As the headings in the editor and the preview have it.
    const files = { 'main.adoc': 'include::shifter.adoc[]\n\n== After\n', 'shifter.adoc': ':leveloffset: +2\n' };
    expect(outlineOf(files, 'main.adoc')).toEqual([expect.objectContaining({ title: 'After', level: 3 })]);
  });

  test('a project that throws does not take the editor with it: the text is read by itself', () => {
    const index = projectOf({ open: '' });
    Object.defineProperty(index, 'book', { get: () => { throw new Error('boom'); } });
    expect(outlineIn(makeEditorState('include::child.adoc[]\n\n== After\n', () => index))).toEqual([expect.objectContaining({ title: 'After', level: 1 })]);
  });

  test('before there is an index of the project, an include brings nothing', () => {
    const outline = getOutline('include::shifter.adoc[]\n\n== After\n');
    expect(outline).toEqual([expect.objectContaining({ title: 'After', level: 1 })]);
  });

  test('keeps a heading that :leveloffset: pushes below level 5, as the page shows it', () => {
    const documentContent = [
      '== Section Foo',
      '',
      ':leveloffset: +6',
      '',
      '=== Section 2',
      '',
    ].join('\n');

    const outline = getOutline(documentContent);
    expect(outline.map(({ title, level }) => [title, level])).toEqual([['Section Foo', 1], ['Section 2', 8]]);
  });

  test('includes the document title at level 0, in document order before sections', () => {
    const outline = getOutline('= Title\n\n== Section\n');
    expect(outline).toEqual([
      expect.objectContaining({ title: 'Title', level: 0 }),
      expect.objectContaining({ title: 'Section', level: 1 }),
    ]);
  });

  test('still excludes a [discrete] heading even though the title (level 0) is now kept', () => {
    const outline = getOutline('= Title\n\n[discrete]\n== Discrete\n\n== Real\n');
    expect(outline.map((entry) => entry.title)).toEqual(['Title', 'Real']);
  });

  test('applies the level offset of the include that brings the file', () => {
    const files = { book: 'include::open.adoc[leveloffset=+2]\n', 'open.adoc': '== Sub' };
    expect(outlineOf(files, 'open.adoc')).toEqual([expect.objectContaining({ title: 'Sub', level: 3 })]);
  });

  test('another index of the project gives another outline, as soon as the editor is told', () => {
    let index = projectOf({ open: '====== {name}\n\nifdef::draft[]\n== Draft\nendif::[]\n' });
    const initial = makeEditorState('====== {name}\n\nifdef::draft[]\n== Draft\nendif::[]\n', () => index);
    expect(outlineIn(initial).map(({ title, level }) => [title, level])).toEqual([['{name}', 5]]);

    index = projectOf({ book: ':name: Acme\n:draft:\n\ninclude::open.adoc[leveloffset=+1]\n', 'open.adoc': initial.doc.toString() }, { open: 'open.adoc' });
    const refreshed = initial.update({ effects: refreshDocumentReadingEffect.of(null) }).state;
    expect(outlineIn(refreshed).map(({ title, level }) => [title, level])).toEqual([['Acme', 6], ['Draft', 2]]);
  });

  test('shows the value of a name in a title that the files around it set', () => {
    const files = { book: ':productname: Acme\n\ninclude::open.adoc[]\n', 'open.adoc': '== {productName} Guide' };
    expect(outlineOf(files, 'open.adoc')).toEqual([expect.objectContaining({ title: 'Acme Guide', level: 1 })]);
  });

  test('shows a title without its markup', () => {
    expect(getOutline('== The *new* `api` &amp; https://example.org[site]\n')).toEqual([expect.objectContaining({ title: 'The new api & site' })]);
  });

  test('leaves an unresolved {attr} reference verbatim in the title', () => {
    expect(getOutline('== {unknown} Guide')).toEqual([expect.objectContaining({ title: '{unknown} Guide' })]);
  });

  test('excludes a heading inside an inactive ifdef branch', () => {
    const documentContent = [
      '== Always',
      '',
      'ifdef::draft[]',
      '== Draft Only',
      'endif::[]',
      '',
      '== After',
      '',
    ].join('\n');
    // `draft` is NOT in scope ⇒ the ifdef branch is inactive ⇒ its heading is excluded.
    expect(getOutline(documentContent).map((entry) => entry.title)).toEqual(['Always', 'After']);
  });

  test('a single-line ifdef::flag[text] (inline content form, no endif) does NOT gate later headings', () => {
    const documentContent = [
      'ifdef::draft[Draft watermark]',
      '',
      '== Real Section',
      '',
      '== Another',
      '',
    ].join('\n');
    // The inline content form has non-empty brackets and no matching `endif`, so it is NOT a region
    // opener. Treating it as one (the bug) would push an unbalanced inactive frame and drop every
    // following heading. Both headings must survive — matching what the preview renders.
    expect(getOutline(documentContent).map((entry) => entry.title)).toEqual(['Real Section', 'Another']);
  });

  test('keeps a heading inside an active ifdef branch', () => {
    const documentContent = [
      'ifdef::draft[]',
      '== Draft Only',
      'endif::[]',
      '',
    ].join('\n');
    // `draft` is in effect at the top of the file: the file inherits it.
    expect(outlineOf({ book: ':draft:\n\ninclude::open.adoc[]\n', 'open.adoc': documentContent }, 'open.adoc').map((entry) => entry.title)).toEqual(['Draft Only']);
  });

  test('excludes a heading inside an active-by-default ifndef branch that resolves inactive', () => {
    const documentContent = [
      'ifndef::draft[]',
      '== Released Only',
      'endif::[]',
      '',
    ].join('\n');
    // `draft` IS in scope ⇒ the ifndef branch is inactive ⇒ its heading is excluded.
    expect(outlineOf({ book: ':draft:\n\ninclude::open.adoc[]\n', 'open.adoc': documentContent }, 'open.adoc')).toEqual([]);
  });
});

test('the outline lists Markdown and two-line titles', () => {
  expect(getOutline('## Md\n\nTwo words\n---------\n\nText.\n').map(({ level, title, line }) => [level, title, line])).toEqual([
    [1, 'Md', 1], [1, 'Two words', 3],
  ]);
});

test('the outline leaves out a marker repeated after the title', () => {
  expect(getOutline('## Setup ##\n\n== In C# ==\n\n## C#\n').map(({ title }) => title)).toEqual(['Setup', 'In C#', 'C#']);
});

describe('asciidoc-outline levels headings by the regions it keeps them by', () => {
  test('a region is decided where it opens, not by what the file sets below it', () => {
    const text = '= Doc\n\nifndef::draft[]\n:leveloffset: +1\n\n== Inside\nendif::[]\n\n== A\n\n:draft:\n';
    expect(getOutline(text).map((entry) => [entry.title, entry.level])).toEqual([['Doc', 0], ['Inside', 2], ['A', 2]]);
  });

  test('a :leveloffset: in a region its scope closes moves no heading', () => {
    const text = '= Doc\n\nifdef::print-only[]\n:leveloffset: +1\nendif::[]\n\n== After\n';
    expect(getOutline(text).find((entry) => entry.title === 'After')?.level).toBe(1);
  });
});

describe('the outline and the project', () => {
  test('a file without an outline has none', () => {
    expect(outlineOfOpenFile(EditorState.create({ doc: '== Title' }))).toBeUndefined();
  });

  test('says where in the text a title stands', () => {
    expect(getOutline('Text.\n\n== One\n\n== Two\n')).toEqual([{ level: 1, title: 'One', line: 3, from: 7 }, { level: 1, title: 'Two', line: 5, from: 15 }]);
  });

  test('a title in a cell of a table belongs to no section', () => {
    expect(getOutline('== Real\n\n|===\na|== In the cell\n|===\n').map(({ title }) => title)).toEqual(['Real']);
  });
});
