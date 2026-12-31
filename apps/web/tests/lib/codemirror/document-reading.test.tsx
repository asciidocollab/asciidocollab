import { EditorState, type ChangeSpec, type Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import type { ProjectSymbolIndex } from '@/lib/codemirror/asciidoc-symbol-index';
import { documentReading, documentReadingField, projectIndexFacet, readingWithOwnLevels, refreshDocumentReadingEffect } from '@/lib/codemirror/document-reading';
import type { FileReading } from '@/lib/codemirror/file-reading';
import { pause } from '@/lib/steps';
import { projectOf } from './helpers/project-of';

const DOC = '== One\n\nifdef::draft[]\n== Draft\nendif::[]\n\n== Two\n';

/** So much text that it is read in several steps. */
const MUCH = 'Text.\n\n'.repeat(5000);
const LONG = `${DOC}${MUCH}`;
/** Puts a title at the start, and so much other text at the end that it is read in several steps as well. */
const paste = (title: string): ChangeSpec => [{ from: 0, insert: `${title}\n\n` }, { from: DOC.length, to: LONG.length, insert: MUCH.replaceAll('T', 'N') }];

/** What a reading says, in short. */
const inShort = ({ titles, leftOut }: FileReading): { titles: string[]; leftOut: number[] } =>
  ({ titles: titles.map(({ line, level, title, isShown }) => `${line}:${level} ${title}${isShown ? '' : ' (left out)'}`), leftOut: [...leftOut] });
const WHOLE = { titles: ['1:1 One', '4:1 Draft (left out)', '7:1 Two'], leftOut: [4] };

describe('what the lines of the open file are', () => {
  let now = 0;
  let step = 0;
  const views: EditorView[] = [];

  beforeEach(() => {
    now = 0;
    step = 0;
    jest.spyOn(performance, 'now').mockImplementation(() => (now += step));
  });
  afterEach(() => {
    for (const view of views.splice(0)) view.destroy();
    jest.restoreAllMocks();
  });

  /** From now on a piece of work has time for one step, or for all. */
  const haveTime = (hasTime: boolean): void => {
    step = hasTime ? 0 : 100;
  };

  const mount = (doc: string, index: () => ProjectSymbolIndex | null = () => null, extension: Extension = documentReadingField): EditorView => {
    const view = new EditorView({ state: EditorState.create({ doc, extensions: [projectIndexFacet.of(index), extension] }), parent: document.body });
    views.push(view);
    return view;
  };

  const settled = async (view: EditorView): Promise<FileReading> => {
    for (let before: FileReading | null = null; before !== documentReading(view.state); await pause()) {
      before = documentReading(view.state);
      for (let turn = 0; turn < 200; turn++) await pause();
    }
    return documentReading(view.state);
  };

  test('is known at once where there is time', () => {
    const view = mount(DOC);
    expect(inShort(documentReading(view.state))).toEqual(WHOLE);
    view.dispatch({ changes: { from: 0, insert: '= Doc\n\n' } });
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['1:0 Doc', '3:1 One', '6:1 Draft (left out)', '9:1 Two'], leftOut: [6] });
  });

  test('stays the same while neither the text nor the project changes', () => {
    const view = mount(DOC);
    const before = documentReading(view.state);
    view.dispatch({ selection: { anchor: 3 } });
    expect(documentReading(view.state)).toBe(before);
  });

  test('knows nothing of the files a text includes while its project is not known', () => {
    expect(inShort(documentReading(mount('include::a.adoc[]\n\n== One').state))).toEqual({ titles: ['3:1 One'], leftOut: [] });
  });

  test('moves with the text when a key has no time for more, and is completed between the keys', async () => {
    const view = mount(LONG);
    haveTime(false);
    view.dispatch({ changes: paste('=== Zero') });
    // What is new waits. What was known stands where its lines are now.
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['3:1 One', '6:1 Draft (left out)', '9:1 Two'], leftOut: [6] });
    expect(inShort(await settled(view))).toEqual({ titles: ['1:2 Zero', '3:1 One', '6:1 Draft (left out)', '9:1 Two'], leftOut: [6] });
  });

  test('keeps the lines that are no sentences, too, where they are now', () => {
    const view = mount(`----\ncode\n----\n\n${MUCH}`);
    haveTime(false);
    view.dispatch({ changes: { from: 0, insert: 'New\n\n' } });
    expect(documentReading(view.state).noProse).toEqual(new Set([3, 4, 5]));
  });

  test('says nothing of a line that is gone', () => {
    const view = mount(LONG);
    haveTime(false);
    view.dispatch({ changes: { from: 0, to: DOC.indexOf('ifdef') } });
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['2:1 Draft (left out)', '5:1 Two'], leftOut: [2] });
    view.dispatch({ changes: { from: 0, to: DOC.indexOf('== Two') - DOC.indexOf('ifdef') } });
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['1:1 Two'], leftOut: [] });
  });

  test('says nothing of a line that is gone either while nothing else is known', () => {
    const view = mount(LONG);
    haveTime(false);
    view.dispatch({ changes: [{ from: 0, to: DOC.indexOf('== Two'), insert: 'New.\n\n' }, { from: DOC.length, to: LONG.length, insert: MUCH.replaceAll('T', 'N') }] });
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['3:1 Two'], leftOut: [] });
  });

  test('opens a file with what there is time for, and completes it', async () => {
    haveTime(false);
    const view = mount(LONG);
    expect(inShort(documentReading(view.state))).toEqual({ titles: [], leftOut: [] });
    expect(inShort(await settled(view))).toEqual(WHOLE);
  });

  test('says what the document shows before it is known what the conditions leave out', async () => {
    // Time for all steps up to the first one that says something.
    const view = mount(LONG);
    const seen: string[][] = [];
    const known = documentReading(view.state);
    for (let steps = 1; steps < 40; steps++) {
      let left = steps;
      jest.mocked(performance.now).mockImplementation(() => (left-- > 0 ? 0 : 1000));
      const { state } = view.state.update({ changes: paste('=== Zero') });
      seen.push(inShort(documentReading(state)).titles);
    }
    expect(known.titles).toHaveLength(3);
    // First what was known, then the new title with what was known of the line left out, then all of it, which is the same.
    expect(new Set(seen.map((titles) => titles.join(',')))).toEqual(new Set(['3:1 One,6:1 Draft (left out),9:1 Two', '1:2 Zero,3:1 One,6:1 Draft (left out),9:1 Two']));
  });

  test('says of a line that is left out what was known of it, until its condition has been looked at', async () => {
    const view = mount(LONG);
    const texts = new Set<string>();
    for (let steps = 1; steps < 40; steps++) {
      let left = steps;
      jest.mocked(performance.now).mockImplementation(() => (left-- > 0 ? 0 : 1000));
      const { state } = view.state.update({ changes: { from: LONG.indexOf('Draft'), to: LONG.indexOf('Draft') + 5, insert: 'Sketch' } });
      texts.add(inShort(documentReading(state)).titles[1]);
    }
    expect([...texts]).toEqual(['4:1 Draft (left out)', '4:1 Sketch (left out)']);
  });

  test('gives up the work for a text that is changed again', async () => {
    const view = mount(LONG);
    haveTime(false);
    view.dispatch({ changes: { from: 0, insert: 'x\n\n' } });
    view.dispatch({ changes: { from: 0, insert: '== First\n\n' } });
    expect(inShort(await settled(view)).titles[0]).toBe('1:1 First');
  });

  test('ends its work with the editor', async () => {
    haveTime(false);
    const view = mount(LONG);
    const { state } = view;
    views.pop()?.destroy();
    for (let turn = 0; turn < 50; turn++) await pause();
    expect(view.state).toBe(state);
  });

  test('looks at the lines again when the project is another one', () => {
    let index: ProjectSymbolIndex | null = null;
    const view = mount(DOC, () => index);
    index = projectOf({ 'book.adoc': ':draft:\n\ninclude::open.adoc[leveloffset=+1]\n', 'open.adoc': DOC }, { open: 'open.adoc' });
    view.dispatch({ effects: refreshDocumentReadingEffect.of(null) });
    expect(inShort(documentReading(view.state))).toEqual({ titles: ['1:2 One', '4:2 Draft', '7:2 Two'], leftOut: [] });
    expect(inShort(readingWithOwnLevels(view.state)).titles).toEqual(['1:1 One', '4:1 Draft', '7:1 Two']);
  });

  test('reads the text by itself where something is wrong with the project', () => {
    const index = projectOf({ open: DOC });
    Object.defineProperty(index, 'book', { get: () => { throw new Error('boom'); } });
    expect(inShort(documentReading(mount(DOC, () => index).state))).toEqual(WHOLE);
  });

  test('keeps what was known when the rest of the work fails', async () => {
    const index = projectOf({ open: DOC });
    const view = mount(DOC, () => index);
    haveTime(false);
    jest.spyOn(index.book, 'linesInSteps').mockImplementation(function* () {
      yield;
      yield;
      throw new Error('boom');
    });
    view.dispatch({ changes: { from: 0, insert: '\n' } });
    expect(inShort(await settled(view))).toEqual({ titles: ['2:1 One', '5:1 Draft (left out)', '8:1 Two'], leftOut: [5] });
  });

  test('is whole for a state that does not keep it, also where there is no time', () => {
    haveTime(false);
    expect(inShort(documentReading(EditorState.create({ doc: LONG })))).toEqual(WHOLE);
  });

  test('is also there for a state that does not keep it', () => {
    expect(inShort(documentReading(EditorState.create({ doc: DOC })))).toEqual(WHOLE);
    expect(inShort(readingWithOwnLevels(EditorState.create({ doc: DOC })))).toEqual(WHOLE);
  });
});
