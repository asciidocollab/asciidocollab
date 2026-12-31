/*
 * @jest-environment jsdom
 */
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { asciidocConditionalDimming, DIMMED_CONDITIONAL_CLASS } from '@/lib/codemirror/conditional-dimming';
import { projectIndexFacet, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import { projectOf } from './helpers/project-of';
import { workInOneGo } from '../../helpers/work-in-one-go';

workInOneGo();

const mounted: EditorView[] = [];
afterEach(() => {
  for (const view of mounted.splice(0)) view.destroy();
});

/** Shows a text in a project with some settings. */
function mount(text: string, attributes: Record<string, string> = {}): EditorView {
  const index = projectOf({ open: text }, { attributes });
  const view = new EditorView({
    state: EditorState.create({ doc: text, extensions: [projectIndexFacet.of(() => index), asciidocConditionalDimming()] }),
    parent: document.body,
  });
  mounted.push(view);
  return view;
}

/** The numbers and texts of the dimmed lines. */
const dimmedIn = (view: EditorView): [number, string][] =>
  [...view.dom.querySelectorAll(`.${DIMMED_CONDITIONAL_CLASS}`)].map((mark) => [view.state.doc.lineAt(view.posAtDOM(mark)).number, mark.textContent ?? '']);

const dimmed = (text: string, attributes?: Record<string, string>): [number, string][] => dimmedIn(mount(text, attributes));

describe('the lines a condition leaves out are dimmed', () => {
  test('the body of an inactive ifdef branch, and not the directives', () => {
    expect(dimmed('before\nifdef::draft[]\nhidden line\nendif::[]\nafter\n')).toEqual([[3, 'hidden line']]);
  });

  test('not that of an active one', () => {
    expect(dimmed('before\nifdef::draft[]\nshown line\nendif::[]\nafter\n', { draft: '' })).toEqual([]);
  });

  test('a conditional on one line that holds its text leaves out this line alone', () => {
    expect(dimmed('ifdef::draft[Draft watermark]\nbody one\nbody two\n')).toEqual([[1, 'ifdef::draft[Draft watermark]']]);
    expect(dimmed('ifndef::draft[Released]\nbody\n')).toEqual([]);
  });

  test('ifndef is the inverse of ifdef', () => {
    const text = 'ifndef::draft[]\nshown when undefined\nendif::[]\n';
    expect(dimmed(text)).toEqual([]);
    expect(dimmed(text, { draft: '' })).toEqual([[2, 'shown when undefined']]);
  });

  test('an inner region inside an inactive outer region, whatever its own test says', () => {
    const lines = dimmed('ifdef::outer[]\na\nifdef::inner[]\nb\nendif::[]\nc\nendif::[]\n', { inner: '' });
    expect(lines).toEqual([[2, 'a'], [4, 'b'], [6, 'c']]);
  });

  test('an unbalanced endif leaves out nothing', () => {
    expect(dimmed('before\nendif::[]\nafter\n')).toEqual([]);
  });

  test('ifeval is decided by the values', () => {
    const text = 'ifeval::[{level} > 2]\nbody\nendif::[]\n';
    expect(dimmed(text, { level: '1' })).toEqual([[2, 'body']]);
    expect(dimmed(text, { level: '5' })).toEqual([]);
  });

  test('an empty line has nothing to dim', () => {
    expect(dimmed('ifdef::draft[]\n\nendif::[]\n')).toEqual([]);
  });

  test('a region is decided where it opens, by what the file sets above it', () => {
    expect(dimmed('ifdef::draft[]\nbefore\nendif::[]\n:draft:\nifdef::draft[]\nafter\nendif::[]\n')).toEqual([[2, 'before']]);
  });

  test('of a comment block that is switched off only the fences', () => {
    expect(dimmed('ifdef::draft[]\n////\nendif::[]\nshown\nifdef::draft[]\n////\nendif::[]\nshown\n')).toEqual([[2, '////'], [6, '////']]);
  });

  test('another index of the project dims other lines, as soon as the editor is told', () => {
    const text = 'ifdef::flag[]\nbody\nendif::[]\n';
    let index = projectOf({ open: text });
    const view = new EditorView({ state: EditorState.create({ doc: text, extensions: [projectIndexFacet.of(() => index), asciidocConditionalDimming()] }), parent: document.body });
    mounted.push(view);
    expect(dimmedIn(view)).toEqual([[2, 'body']]);
    index = projectOf({ open: text }, { attributes: { flag: '' } });
    view.dispatch({ effects: refreshDocumentReadingEffect.of(null) });
    expect(dimmedIn(view)).toEqual([]);
  });

  test('before there is an index nothing is set, so an ifdef leaves its body out', () => {
    const view = new EditorView({ state: EditorState.create({ doc: 'ifdef::draft[]\nhidden\nendif::[]\n', extensions: [asciidocConditionalDimming()] }), parent: document.body });
    mounted.push(view);
    expect(dimmedIn(view)).toEqual([[2, 'hidden']]);
    view.dispatch({ changes: { from: 0, insert: ':draft:\n' } });
    expect(dimmedIn(view)).toEqual([]);
  });
});
