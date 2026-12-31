import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { asciidocAttributeReferences, attributeReferences, KNOWN_ATTRIBUTE_CLASS } from '@/lib/codemirror/asciidoc-attribute-references';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { projectIndexFacet, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import { workInOneGo } from '../../helpers/work-in-one-go';
import { projectOf } from './helpers/project-of';

workInOneGo();

const stateOf = (text: string, index: () => ProjectSymbolIndex | null = () => null, anchor = 0): EditorState =>
  EditorState.create({ doc: text, selection: { anchor }, extensions: [projectIndexFacet.of(index), asciidocAttributeReferences()] });

/** The references of a text with what stands for them, `null` for a known one that stays. */
const shownIn = (text: string, index: ProjectSymbolIndex | null = null): string[] =>
  attributeReferences(stateOf(text, () => index), [{ from: 0, to: text.length }]).map(({ from, to, value }) => `${text.slice(from, to)}=${value}`);

/** The open file below some lines of its book. */
const below = (lines: string, open: string, options = {}): ProjectSymbolIndex => projectOf({ 'book.adoc': `${lines}\n\ninclude::open.adoc[]\n`, 'open.adoc': open }, { open: 'open.adoc', ...options });

describe('the references of a text', () => {
  it.each([
    ['set above', ':version: 1.2.3\n\nRelease {version} now.', ['{version}=1.2.3']],
    ['set below', 'See {version}.\n\n:version: 9', []],
    ['set nowhere', 'Use {missing} here.', []],
    ['set in a listing', '----\n:secret: shhh\n----\n\nSee {secret}.', []],
    ['in a listing', ':version: 1\n\n----\nrelease {version}\n----', []],
    ['in a listing that replaces attributes', ':version: 1\n\n[subs=attributes]\n----\nrelease {version}\n----', ['{version}=1']],
    ['unset', ':x: 1\n:x!:\n\nValue {x}.', []],
    ['set to nothing', ':toc:\n\nList {toc} here.', ['{toc}=']],
    ['with a value made of another', ':first: Jane\n:full: {first} Doe\n\nHello {full}.', ['{first}=Jane', '{full}=Jane Doe']],
    ['with an unknown one in its value', ':full: {missing} Doe\n\nHello {full}.', ['{full}={missing} Doe']],
    ['twice in a line, in another case', ':a: X\n\n{a} and {A}', ['{a}=X', '{A}=X']],
    ['set in the line', '{set:basedir:src/main}\n\nBuilt in {basedir}.', ['{basedir}=src/main']],
    ['set in the line, below it', 'See {basedir}.\n\n{set:basedir:src}', []],
    ['unset in the line', ':x: 1\n\n{set:x!}\n\nValue {x}.', []],
    ['of the header', '= Handbook\nAna Silva\n\n{doctitle} by {author}.', ['{doctitle}=Handbook', '{author}=Ana Silva']],
    ['that count', 'Step {counter:step}, {counter:step}{counter2:step}, {step}.', ['{counter:step}=1', '{counter:step}=2', '{step}=3']],
    ['with formatting in its value', ':n: pass:q[*bold*]\n\n{n}', ['{n}=bold']],
    ['to a character', 'a{nbsp}b {lt} {empty}', []],
    ['to a character that is redefined', ':nbsp: x\n\na{nbsp}b', ['{nbsp}=x']],
    ['set in a plain cell, which is text', ':x: A\n\n|===\n|cell\n\n:x: B\n|===\n\n{x}', ['{x}=A']],
    ['asked for by a condition', ':x: A\n\nifdef::x[]\n{x}\nendif::[]', ['{x}=A']],
    ['asked for by a condition that is not met', 'ifdef::x[]\nText {x}\nendif::[]', []],
    ['below a condition that is not met', 'ifdef::x[]\n:y: 1\n{y}\nendif::[]\n\n{y}', ['{y}=1']],
    ['on a line that the page leaves out', ':x: 1\n:attribute-missing: drop-line\n\na\n{nope} pass:a[{x}]', []],
    ['nowhere at all', '', []],
  ])('%s', (_, text, shown) => {
    expect(shownIn(text)).toEqual(shown);
  });

  it('have the values that the files around the open one give them, until it sets others itself', () => {
    const open = '{v}\n\n:v: child\n\n{v}\n\n:v!:\n\n{V}';
    expect(shownIn(open, below(':v: parent', open))).toEqual(['{v}=parent', '{v}=child', '{V}=null']);
  });

  it('follow what the page has where a condition asks for its format', () => {
    const text = 'ifndef::web[:edition: print]\nifdef::web[:edition: online]\n\nThe {edition} edition.';
    expect(shownIn(text)).toEqual(['{edition}=print']);
    expect(shownIn(text, projectOf({ 'open.adoc': text }, { attributes: { web: '' } }))).toEqual(['{edition}=online']);
  });

  it('are known where some file sets them, also below, and unknown otherwise', () => {
    const open = 'See {productName} and {mystery}.\n\n----\n{productname}\n----\n\nstem:[\\bar{productname}] +{productname}+ \\{productname}\n\n[subs=attributes]\n----\n{productname}\n----';
    const index = projectOf({ 'book.adoc': 'include::open.adoc[]\n\n:productName: Acme\n', 'open.adoc': open }, { open: 'open.adoc' });
    expect(shownIn(open, index)).toEqual(['{productName}=null', '{productname}=null']);
    expect(shownIn(open)).toEqual([]);
  });

  it('are looked for only where the editor shows the text', () => {
    const text = ':a: X\n\n{a}\n\n{a}\n\n{a}';
    expect(attributeReferences(stateOf(text), [{ from: 11, to: 14 }])).toEqual([{ from: 12, to: 15, value: 'X' }]);
  });
});

describe('the editor', () => {
  const views: EditorView[] = [];

  afterEach(() => {
    for (const view of views.splice(0)) view.destroy();
  });

  const mount = (text: string, index?: () => ProjectSymbolIndex | null, anchor?: number): EditorView => {
    const view = new EditorView({ state: stateOf(text, index, anchor), parent: document.body });
    views.push(view);
    return view;
  };
  const values = (view: EditorView): Array<string | null> => [...view.dom.querySelectorAll('.cm-ad-attr-value')].map(({ textContent }) => textContent);
  const known = (view: EditorView): Array<string | null> => [...view.dom.querySelectorAll(`.${KNOWN_ATTRIBUTE_CLASS}`)].map(({ textContent }) => textContent);

  const TEXT = ':a: X\n\n{a} tail\n';

  it('shows the value and leaves the text as it is', () => {
    const view = mount(TEXT);
    expect(values(view)).toEqual(['X']);
    expect(view.dom.querySelector('.cm-ad-attr-value')?.getAttribute('title')).toBe('Resolved attribute value (source unchanged)');
    expect(view.state.doc.toString()).toBe(TEXT);
  });

  it('shows a reference as it is written while the cursor touches it', () => {
    const view = mount(TEXT, undefined, 7);
    expect([values(view), known(view)]).toEqual([[], ['{a}']]);
    view.dispatch({ selection: { anchor: 11 } });
    expect([values(view), known(view)]).toEqual([['X'], []]);
    view.dispatch({ selection: { anchor: 10 } });
    expect([values(view), known(view)]).toEqual([[], ['{a}']]);
  });

  it('lets a click on the value reach the text', () => {
    const view = mount(TEXT);
    const reached = jest.fn();
    const handler = EditorView.domEventHandlers({ mousedown: () => { reached(); return true; } });
    view.setState(EditorState.create({ doc: TEXT, extensions: [asciidocAttributeReferences(), handler] }));
    view.dom.querySelector('.cm-ad-attr-value')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it('follows what is typed, and keeps what is the same', () => {
    const view = mount(TEXT);
    const before = view.dom.querySelector('.cm-ad-attr-value');
    view.dispatch({ changes: { from: view.state.doc.length, insert: 'more {a}\n' } });
    expect(values(view)).toEqual(['X', 'X']);
    expect(view.dom.querySelector('.cm-ad-attr-value')).toBe(before);
    view.dispatch({ changes: { from: 4, to: 5, insert: 'NEW' } });
    expect(values(view)).toEqual(['NEW', 'NEW']);
  });

  it('keeps its marks while neither the text, nor the cursor, nor the project changes', () => {
    const view = mount(TEXT);
    const before = view.dom.querySelector('.cm-ad-attr-value');
    view.dispatch({ effects: [] });
    expect(view.dom.querySelector('.cm-ad-attr-value')).toBe(before);
  });

  it('shows what the project says as soon as that is known', () => {
    const open = 'Use {product} and {later}.\n';
    let index: ProjectSymbolIndex | null = null;
    const view = mount(open, () => index);
    expect([values(view), known(view)]).toEqual([[], []]);
    index = projectOf({ 'book.adoc': ':product: Acme\n\ninclude::open.adoc[]\n\n:later: x\n', 'open.adoc': open }, { open: 'open.adoc' });
    view.dispatch({ effects: refreshDocumentReadingEffect.of(null) });
    expect([values(view), known(view)]).toEqual([['Acme'], ['{later}']]);
  });
});
