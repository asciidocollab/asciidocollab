/*
 * @jest-environment jsdom
 */
import fs from 'node:fs';
import path from 'node:path';
import { buildParser } from '@lezer/generator';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { LRLanguage, LanguageSupport } from '@codemirror/language';
import { asciidocHeadingLevels, headingLevelClass } from '@/lib/codemirror/asciidoc-heading-levels';
import { projectIndexFacet, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { projectOf } from './helpers/project-of';
import { createTestBlockTokenizer, createTestBlockContext } from '../../helpers/asciidoc-test-tokenizer';
import { workInOneGo } from '../../helpers/work-in-one-go';

workInOneGo();

// How the titles of the open file look: the class of each level, and the live decorations.
//
// The file opens with a single-star `@jest-environment jsdom` docblock (not a JSDoc `/** */`
// comment) so eslint-plugin-jsdoc does not flag the Jest pragma as an unknown tag; jest-docblock
// still reads it and mounts the EditorView in a DOM. The pragma must be the very first comment.

const grammarPath = path.resolve(__dirname, '../../../src/lib/codemirror/asciidoc.grammar');
const grammarSource = fs.readFileSync(grammarPath, 'utf8');
const lezerParser = buildParser(grammarSource, {
  externalTokenizer: (_name: string, terms: Record<string, number>) => createTestBlockTokenizer(terms),
  contextTracker: (terms: Record<string, number>) => createTestBlockContext(terms),
});
const asciidocLang = new LanguageSupport(LRLanguage.define({ name: 'asciidoc', parser: lezerParser }));

const mounted: EditorView[] = [];

/** Mounts an editor with the language and the looks of the titles, in a project where one is given. */
function mount(documentContent: string, index: () => ProjectSymbolIndex | null = () => null): EditorView {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    state: EditorState.create({
      doc: documentContent,
      extensions: [asciidocLang, projectIndexFacet.of(index), asciidocHeadingLevels()],
    }),
    parent,
  });
  mounted.push(view);
  return view;
}

/** A book that includes the open file with a level offset. */
const bookWith = (open: string, offset: number): ProjectSymbolIndex => projectOf({ book: `= Book\n\ninclude::open.adoc[leveloffset=+${offset}]\n`, 'open.adoc': open }, { open: 'open.adoc' });

/** Mounts a file that a book includes with a level offset. */
const mountIncluded = (open: string, offset: number): EditorView => {
  const index = bookWith(open, offset);
  return mount(open, () => index);
};

/** Reads the rendered `.cm-line` class lists in document order. */
function lineClasses(view: EditorView): string[] {
  return [...view.dom.querySelectorAll('.cm-line')].map((line) => line.className);
}

afterEach(() => {
  for (const view of mounted.splice(0)) view.destroy();
});

describe('headingLevelClass', () => {
  test.each([0, 1, 2, 3, 4, 5])('level %i has a look of its own', (level) => {
    expect(headingLevelClass({ level, isDiscrete: false })).toBe(`cm-ad-h${level}`);
  });

  test.each([6, 8, 12])('level %i looks like the deepest one that has a look', (level) => {
    expect(headingLevelClass({ level, isDiscrete: false })).toBe('cm-ad-h5');
  });

  test('appends the discrete class for a [discrete] heading', () => {
    expect(headingLevelClass({ level: 2, isDiscrete: true })).toBe('cm-ad-h2 cm-ad-discrete');
  });
});

describe('asciidocHeadingLevels — ViewPlugin decorations', () => {
  test('styles each heading line by its effective level', () => {
    const documentContent = '= L0\n\n== L1\n\n=== L2\n\n==== L3\n\n===== L4\n\n====== L5';
    const classes = lineClasses(mount(documentContent));
    expect(classes).toEqual([
      'cm-line cm-ad-h0',
      'cm-line',
      'cm-line cm-ad-h1',
      'cm-line',
      'cm-line cm-ad-h2',
      'cm-line',
      'cm-line cm-ad-h3',
      'cm-line',
      'cm-line cm-ad-h4',
      'cm-line',
      'cm-line cm-ad-h5',
    ]);
  });

  test('marks a [discrete] heading with the discrete class', () => {
    const view = mount('[discrete]\n== Floating');
    expect(lineClasses(view)).toEqual(['cm-line', 'cm-line cm-ad-h1 cm-ad-discrete']);
  });

  test('leaves non-heading lines unstyled', () => {
    const view = mount('Just a paragraph.');
    expect(lineClasses(view)).toEqual(['cm-line']);
  });

  test('a file without a project counts as the main one', () => {
    expect(lineClasses(mount('== Sub'))).toEqual(['cm-line cm-ad-h1']);
  });

  test('a line that looks like a title in the middle of a paragraph loses the look of one', () => {
    expect(lineClasses(mount('Text\n== No title')).at(-1)).not.toMatch(/cm-ad-h\d/);
  });

  test('a line that only the grammar takes for a title loses the look of one', () => {
    // A comment block that nothing closes goes on to the end.
    expect(lineClasses(mount('////\n== No title'))).toEqual(['cm-line', 'cm-line cm-ad-suppressed-heading']);
  });
});

describe('asciidocHeadingLevels — regions, with no project index', () => {
  test('decides regions as the HTML preview does, as the outline does', () => {
    const view = mount('ifdef::backend-pdf[]\n:leveloffset: +1\nendif::[]\nifdef::backend-html5[]\n:leveloffset: +1\nendif::[]\n\n== After');
    expect(lineClasses(view).at(-1)).toBe('cm-line cm-ad-h2');
  });

  test('decides regions from the start the outline decides them from', () => {
    const text = 'ifeval::["{doctype}" == "book"]\n:leveloffset: +1\nendif::[]\n\n== After';
    const index = projectOf({ open: text }, { attributes: { doctype: 'book' } });
    const view = mount(text, () => index);
    expect(lineClasses(view).at(-1)).toBe('cm-line cm-ad-h2');
  });
});

describe('asciidocHeadingLevels — inherited offset', () => {
  test('a non-zero inherited offset shifts the effective level', () => {
    // `== Sub` is raw level 1; an inherited offset of +2 makes its effective level 3.
    const view = mountIncluded('== Sub', 2);
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h3']);
  });

  // ── Attribute-form :leveloffset: combined with the inherited include offset ──
  test('attribute-form :leveloffset: +1 composes with the inherited offset', () => {
    // The file is included with an inherited offset of +1; a `== After` heading is effective 2,
    // and after an attribute-form `:leveloffset: +1` the next heading is effective 3.
    const view = mountIncluded('== Before\n\n:leveloffset: +1\n\n== After', 1);
    expect(lineClasses(view)).toEqual([
      'cm-line cm-ad-h2', // == Before — raw 1 + inherited 1
      'cm-line',
      'cm-line', // :leveloffset: +1
      'cm-line',
      'cm-line cm-ad-h3', // == After — raw 1 + inherited 1 + attribute form 1
    ]);
  });

  test('attribute-form :leveloffset!: takes the inherited offset away as well', () => {
    const view = mountIncluded(':leveloffset: +2\n\n== A\n\n:leveloffset!:\n\n== B', 1);
    expect(lineClasses(view)).toEqual([
      'cm-line', // :leveloffset: +2
      'cm-line',
      'cm-line cm-ad-h4', // == A — raw 1 + inherited 1 + attribute form 2
      'cm-line',
      'cm-line', // :leveloffset!:
      'cm-line',
      'cm-line cm-ad-h1', // == B — no offset is left
    ]);
  });
});

describe('asciidocHeadingLevels — no deepest level', () => {
  test('a title below level 5 looks like one of level 5', () => {
    const view = mountIncluded('====== Deep', 1);
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h5']);
    expect(view.dom.querySelector('.cm-ad-heading-marker')?.textContent).toBe('======');
  });

  test('so does one that a :leveloffset: in the file moves there', () => {
    const view = mount('== Section Foo\n\n:leveloffset: +6\n\n=== Section 2');
    expect(lineClasses(view)).toEqual([
      'cm-line cm-ad-h1', // == Section Foo
      'cm-line',
      'cm-line', // :leveloffset: +6
      'cm-line',
      'cm-line cm-ad-h5', // === Section 2, at level 8
    ]);
  });
});

describe('asciidocHeadingLevels — update paths', () => {
  test('a document edit recomputes the decorations', () => {
    const view = mount('Just text');
    expect(lineClasses(view)).toEqual(['cm-line']);

    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: '== Promoted' } });
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h1']);
  });

  test('another index of the project gives other levels, as soon as the editor is told', () => {
    let index = bookWith('== Sub', 0);
    const view = mount('== Sub', () => index);
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h1']);

    index = bookWith('== Sub', 2);
    view.dispatch({ selection: { anchor: 0 } });
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h1']);

    view.dispatch({ effects: refreshDocumentReadingEffect.of(null) });
    expect(lineClasses(view)).toEqual(['cm-line cm-ad-h3']);
  });
});

describe('heading = marker recedes via cm-ad-heading-marker', () => {
  test('= marker span exists and carries the heading-marker class', () => {
    const view = mount('= Title');
    const markerSpan = view.dom.querySelector('.cm-ad-heading-marker');
    expect(markerSpan).not.toBeNull();
    expect(markerSpan!.textContent).toBe('=');
  });

  test('== marker span covers exactly the two = characters', () => {
    const view = mount('== Section');
    const markerSpan = view.dom.querySelector('.cm-ad-heading-marker');
    expect(markerSpan).not.toBeNull();
    expect(markerSpan!.textContent).toBe('==');
  });

  test('=== marker span covers three = characters', () => {
    const view = mount('=== Sub');
    const markerSpan = view.dom.querySelector('.cm-ad-heading-marker');
    expect(markerSpan).not.toBeNull();
    expect(markerSpan!.textContent).toBe('===');
  });

  test('a title made by the line below it has no marker', () => {
    expect(mount('Two words\n---------').dom.querySelector('.cm-ad-heading-marker')).toBeNull();
  });
});

describe('asciidocHeadingLevels — a region opened inside a verbatim block', () => {
  test('gates the :leveloffset: below it, as the preprocessor reads the directive there', () => {
    const view = mount('----\nifdef::backend-pdf[]\n----\n:leveloffset: +1\nendif::[]\n----\n\n== After');
    expect(lineClasses(view).at(-1)).toBe('cm-line cm-ad-h1');
  });
  test('reads no region inside a comment block', () => {
    const view = mount('////\nifdef::backend-pdf[]\n////\n:leveloffset: +1\n\n== After');
    expect(lineClasses(view).at(-1)).toBe('cm-line cm-ad-h2');
  });
});

test('a heading that a conditional holds on its line recedes the marker in the brackets', () => {
  const view = mount(':draft:\n\nifdef::draft[== Draft]\n\nifndef::draft[== Released]');
  expect(lineClasses(view)).toEqual(['cm-line', 'cm-line', 'cm-line cm-ad-h1', 'cm-line', 'cm-line cm-ad-h1']);
  const marker = view.dom.querySelector('.cm-ad-heading-marker');
  expect([marker?.previousSibling?.textContent, marker?.textContent]).toEqual(['ifdef::draft[', '==']);
});
