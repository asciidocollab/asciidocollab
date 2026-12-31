import { EditorState } from '@codemirror/state';
import { definitionAtCursor, definesInRange, nameInLine } from '@/lib/codemirror/rename-suggestion/rename-detector';
import { projectIndexFacet } from '@/lib/codemirror/document-reading';
import { projectOf } from '../helpers/project-of';
import { readingOf } from '../helpers/reading-of';
import { workInOneGo } from '../../../helpers/work-in-one-go';

workInOneGo();

/** Build a state whose cursor sits at the first occurrence of `caret` inside `doc` (caret stripped). */
function stateWithCaret(document: string): EditorState {
  const at = document.indexOf('|');
  if (at === -1) throw new Error('test doc must contain a | caret marker');
  const text = document.slice(0, at) + document.slice(at + 1);
  return EditorState.create({ doc: text, selection: { anchor: at } });
}

/** Like {@link stateWithCaret}, for a file that a book includes below some lines. */
function stateInBook(lines: string, document: string): EditorState {
  const text = document.replaceAll('|', '');
  const index = projectOf({ 'book.adoc': `${lines}\n\ninclude::open.adoc[]\n`, 'open.adoc': text }, { open: 'open.adoc' });
  return EditorState.create({ doc: text, selection: { anchor: document.indexOf('|') }, extensions: projectIndexFacet.of(() => index) });
}

describe('definitionAtCursor', () => {
  test('detects an attribute definition with the cursor inside the name', () => {
    const result = definitionAtCursor(stateWithCaret(':product-|name: Acme\n'));
    expect(result).toEqual({ kind: 'attribute', name: 'product-name', range: { from: 0, to: 14 } });
  });

  test('detects an unset attribute definition (:name!:)', () => {
    const result = definitionAtCursor(stateWithCaret(':fea|ture!:\n'));
    expect(result).toMatchObject({ kind: 'attribute', name: 'feature' });
  });

  test('detects a [[id]] block anchor definition', () => {
    const result = definitionAtCursor(stateWithCaret('[[install-|guide]]\n== Setup\n'));
    expect(result).toMatchObject({ kind: 'anchor', name: 'install-guide' });
  });

  test('detects a [#id] anchor definition', () => {
    const result = definitionAtCursor(stateWithCaret('[#install-|guide]\n'));
    expect(result).toMatchObject({ kind: 'anchor', name: 'install-guide' });
  });

  test('detects a bibliography anchor definition, the whole entry as its range', () => {
    const result = definitionAtCursor(stateWithCaret('* [[[okafor|2021,1]]] C. Okafor.\n'));
    expect(result).toEqual({ kind: 'anchor', name: 'okafor2021', range: { from: 2, to: 20 } });
  });

  test('detects an anchor with reference text', () => {
    const result = definitionAtCursor(stateWithCaret('[[inst|all,Installing]]\n'));
    expect(result).toMatchObject({ kind: 'anchor', name: 'install' });
  });

  test('detects an anchor:id[] macro definition', () => {
    const result = definitionAtCursor(stateWithCaret('anchor:install-|guide[]\n'));
    expect(result).toMatchObject({ kind: 'anchor', name: 'install-guide' });
  });

  test('returns null on an attribute REFERENCE (not a definition site)', () => {
    expect(definitionAtCursor(stateWithCaret('See {product-|name} for details.\n'))).toBeNull();
  });

  test('detects an inline {set:name:value} attribute definition', () => {
    const result = definitionAtCursor(stateWithCaret('{set:my|var:value}\n'));
    expect(result).toMatchObject({ kind: 'attribute', name: 'myvar' });
  });

  test('detects an inline {set:name!} unset definition', () => {
    expect(definitionAtCursor(stateWithCaret('{set:fl|ag!}\n'))).toMatchObject({ kind: 'attribute', name: 'flag' });
  });

  test('returns null when the cursor is on the VALUE of {set:name:value} (not renaming the name)', () => {
    expect(definitionAtCursor(stateWithCaret('{set:myvar:va|lue}\n'))).toBeNull();
  });

  test('returns null on an xref reference', () => {
    expect(definitionAtCursor(stateWithCaret('See <<install-|guide>>.\n'))).toBeNull();
  });

  test('detects a counter with the cursor on its name', () => {
    expect(definitionAtCursor(stateWithCaret('Step {counter:st|ep}.\n'))).toEqual({ kind: 'attribute', name: 'step', range: { from: 5, to: 19 } });
    expect(definitionAtCursor(stateWithCaret('Step {coun|ter:step}.\n'))).toBeNull();
  });

  test.each([
    ['right below a line of text', 'Text.\n:na|me: x\n'], ['in a listing', '----\n:na|me: x\n----\n'], ['in a comment', '// {set:na|me:x}\n'], ['in a listing that shows it', '----\n{set:na|me:x}\n----\n'],
  ])('returns null for what looks like a definition %s', (_, document) => {
    expect(definitionAtCursor(stateWithCaret(document))).toBeNull();
  });

  test('gives the name as it is written', () => {
    expect(definitionAtCursor(stateWithCaret(':Product|Name!:\n'))).toEqual({ kind: 'attribute', name: 'ProductName', range: { from: 0, to: 14 } });
  });

  test('returns null when the cursor is not on any symbol', () => {
    expect(definitionAtCursor(stateWithCaret('Just some | prose here.\n'))).toBeNull();
  });

  test('returns null when the cursor is on the line but outside the definition token', () => {
    expect(definitionAtCursor(stateWithCaret(':name: value here |end\n'))).toBeNull();
  });

  test('detects a section heading via its auto-generated id', () => {
    const result = definitionAtCursor(stateWithCaret('== Install |Guide\n\nbody\n'));
    expect(result).toMatchObject({ kind: 'heading', name: '_install_guide' });
  });

  test('ignores a heading that has an explicit id (its derived id is not the target)', () => {
    expect(definitionAtCursor(stateWithCaret('[#custom]\n== Install |Guide\n'))).toBeNull();
  });

  test.each([
    ['id starting with an underscore', '[[_intro]]\n== Install |Guide\n'],
    ['id starting with a non-ASCII letter', '[#été]\n== Install |Guide\n'],
  ])('ignores a heading with an explicit %s', (_label, source) => {
    expect(definitionAtCursor(stateWithCaret(source))).toBeNull();
  });

  test('ignores the level-0 document title', () => {
    expect(definitionAtCursor(stateWithCaret('= Document |Title\n'))).toBeNull();
  });

  test('ignores a "== Foo" line absorbed into a preceding paragraph (defines no section id)', () => {
    // Prose with no blank line before `== Setup` opens a paragraph that absorbs it, so Asciidoctor
    // renders it as body text, not a section — it must not be offered as a renameable heading.
    expect(definitionAtCursor(stateWithCaret('Some prose here.\n== Se|tup\n'))).toBeNull();
  });

  test("derives the heading id with the file's own idprefix/idseparator", () => {
    const result = definitionAtCursor(stateWithCaret(':idprefix: sect_\n:idseparator: -\n\n== Install |Guide\n'));
    expect(result).toMatchObject({ kind: 'heading', name: 'sect_install-guide' });
  });

  test('offers no heading rename when sectids is off (the heading has no auto id)', () => {
    expect(definitionAtCursor(stateWithCaret(':sectids!:\n\n== Install |Guide\n'))).toBeNull();
  });

  test('derives the heading id with an idprefix and idseparator that a file around it sets', () => {
    // As the server and the preview have it, so that the rename finds the links to it.
    const result = definitionAtCursor(stateInBook(':idprefix: sect_\n:idseparator: -', '== Install |Guide\n'));
    expect(result).toMatchObject({ kind: 'heading', name: 'sect_install-guide' });
  });

  test('names a title by the number its id gets behind one with the same text in another file', () => {
    expect(definitionAtCursor(stateInBook('= Book\n\n== Install Guide', '== Install |Guide\n'))).toMatchObject({ kind: 'heading', name: '_install_guide_2' });
  });

  test('offers no heading rename for a title in a cell of a table', () => {
    const table = '|===\na|text\n\n== Install Guide\n|===\n';
    expect(definitionAtCursor(EditorState.create({ doc: table, selection: { anchor: table.indexOf('Guide') } }))).toBeNull();
  });
});

describe('definitionAtCursor on Markdown and two-line titles and one a conditional holds', () => {
  test.each([
    ['## Set|up\n', '_setup', { from: 0, to: 8 }],
    ['Set|up\n-----\n', '_setup', { from: 0, to: 5 }],
    ['ifdef::draft[== Set|up]\n', '_setup', { from: 0, to: 22 }],
  ])('names the section of %j', (document, name, range) => {
    expect(definitionAtCursor(stateWithCaret(document))).toEqual({ kind: 'heading', name, range });
  });
});

const defines = (document: string, from: number, to: number, kind: 'attribute' | 'anchor' | 'heading', name: string) =>
  definesInRange(EditorState.create({ doc: document }), { from, to }, kind, name);

describe('definesInRange', () => {
  test('finds a definition of each kind, wherever the cursor is', () => {
    expect(defines('Text.\n\n:edition: 3\n', 7, 16, 'attribute', 'edition')).toBe(true);
    expect(defines('{set:edition:3}\n', 0, 15, 'attribute', 'edition')).toBe(true);
    expect(defines('Text.\n\n== Edition\n', 7, 17, 'heading', '_edition')).toBe(true);
    expect(defines('Text.\n', 0, 40, 'attribute', 'edition')).toBe(false);
  });

  test('looks past a neighbour before the definition and a line inserted there', () => {
    expect(defines('[[first]][[intro]]\n', 9, 18, 'anchor', 'intro')).toBe(true);
    expect(defines('[[first]][[intro]]\n', 9, 18, 'anchor', 'first')).toBe(false);
    expect(defines(':other: x\n:edition: 3\n', 0, 19, 'attribute', 'edition')).toBe(true);
  });

  test('compares attribute names in any letter case, and anchors exactly', () => {
    expect(defines(':Edition: 3\n', 0, 9, 'attribute', 'edition')).toBe(true);
    expect(defines('[[Intro]]\n', 0, 9, 'anchor', 'intro')).toBe(false);
  });
});

describe('nameInLine', () => {
  const text = 'See {set:edition:2} and [[first]]here, [[second]]there.\nPlain text.';
  const { doc } = EditorState.create({ doc: text });

  test('passes over a definition of another kind', () => {
    expect(nameInLine(doc, null, 0, 'anchor')).toBe('first');
  });

  test('takes the definition that the given place touches, or else the next one', () => {
    expect(nameInLine(doc, null, text.indexOf('here'), 'anchor')).toBe('first');
    expect(nameInLine(doc, null, text.indexOf('ere,'), 'anchor')).toBe('second');
  });

  test('takes an attribute from what the text is read as', () => {
    expect(nameInLine(doc, readingOf(text), 0, 'attribute')).toBe('edition');
    expect(nameInLine(doc, readingOf(text), text.indexOf('first'), 'attribute')).toBeNull();
    expect(nameInLine(doc, null, 0, 'attribute')).toBeNull();
  });

  test('finds nothing in a line without a definition, or behind the last one', () => {
    expect(nameInLine(doc, null, text.indexOf('Plain'), 'anchor')).toBeNull();
    expect(nameInLine(doc, null, text.indexOf('here.'), 'anchor')).toBeNull();
  });
});
