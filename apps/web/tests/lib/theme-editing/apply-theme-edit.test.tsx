import { history, redo, undo } from '@codemirror/commands';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { collabExtensions, COLLAB_YTEXT_KEY } from '@/components/editor/editor-collab-extensions';
import { collabUndoManager } from '@/lib/codemirror/collab-undo-manager';
import { applyThemeEdit } from '@/lib/theme-editing/apply-theme-edit';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';

const THEME = 'base:\n  font-size: 12\n  font-color: 333333\n';
const size = (value: number): ThemeEdit => ({ kind: 'set-value', key: 'base.font-size', value });
const withSize = (value: number): string => THEME.replace('12', String(value));

/** An editor with the ways to take a step back and forward again. */
interface Opened {
  readonly view: EditorView;
  readonly undo: () => void;
  readonly redo: () => void;
  /** Lets so much time pass that a change is no longer joined to the one before. */
  readonly pause: () => void;
  /**
   * Changes the text as a colleague would.
   *
   * @param from - Where the text goes in.
   * @param text - What the colleague writes.
   */
  readonly colleague?: (from: number, text: string) => void;
}

function openAlone(): Opened {
  const view = new EditorView({ state: EditorState.create({ doc: THEME, extensions: [history()] }) });
  return { view, undo: () => undo(view), redo: () => redo(view), pause: () => jest.advanceTimersByTime(5000) };
}

function openShared(): Opened {
  const document_ = new Y.Doc();
  const text = document_.getText(COLLAB_YTEXT_KEY);
  text.insert(0, THEME);
  const view = new EditorView({ state: EditorState.create({ doc: THEME, extensions: [collabExtensions(document_, new Awareness(document_), 'theme')] }) });
  const manager = view.state.facet(collabUndoManager);
  if (manager === undefined) throw new Error('A shared document has an undo manager.');
  return {
    view,
    undo: () => manager.undo(),
    redo: () => manager.redo(),
    pause: () => {
      // The manager looks at the real clock, which a test cannot move.
      manager.lastChange = 1;
    },
    colleague: (from, added) => document_.transact(() => text.insert(from, added), 'colleague'),
  };
}

const textOf = ({ view }: Opened): string => view.state.doc.toString();
const type = ({ view }: Opened, text: string): void => view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.type' });

describe.each([
  ['a file of one member', openAlone],
  ['a shared document', openShared],
])('changing %s from a control', (_label, open) => {
  let opened: Opened;
  beforeEach(() => {
    jest.useFakeTimers({ now: 1_000_000 });
    opened = open();
  });
  afterEach(() => {
    opened.view.destroy();
    jest.useRealTimers();
  });

  const change = (edit: ThemeEdit, adjustment?: symbol) => applyThemeEdit(opened.view, edit, { isLive: true, adjustment });

  it('changes the text', () => {
    expect(change(size(14))).toEqual({ done: true });
    expect(textOf(opened)).toBe(withSize(14));
  });

  it('makes each change a step of its own, however quickly they follow', () => {
    type(opened, '# a');
    change(size(13));
    change(size(14));
    type(opened, 'b');
    opened.undo();
    expect(textOf(opened)).toBe(`${withSize(14)}# a`);
    opened.undo();
    expect(textOf(opened)).toBe(`${withSize(13)}# a`);
    opened.undo();
    expect(textOf(opened)).toBe(`${THEME}# a`);
    opened.redo();
    expect(textOf(opened)).toBe(`${withSize(13)}# a`);
  });

  it('makes one step of one movement, however long it takes', () => {
    const drag = Symbol('drag');
    change(size(11));
    for (const value of [13, 14, 15]) {
      change(size(value), drag);
      opened.pause();
    }
    expect(textOf(opened)).toBe(withSize(15));
    opened.undo();
    expect(textOf(opened)).toBe(withSize(11));
    opened.redo();
    expect(textOf(opened)).toBe(withSize(15));
  });

  it('keeps two movements apart', () => {
    change(size(13), Symbol('first'));
    change(size(14), Symbol('second'));
    opened.undo();
    expect(textOf(opened)).toBe(withSize(13));
  });

  it('does not join what the member did in between', () => {
    const drag = Symbol('drag');
    change(size(13), drag);
    opened.pause();
    type(opened, '# note');
    change(size(14), drag);
    opened.undo();
    expect(textOf(opened)).toBe(`${withSize(13)}# note`);
  });

  it('does not join a movement that was undone', () => {
    const drag = Symbol('drag');
    change(size(13), drag);
    opened.undo();
    change(size(14), drag);
    opened.undo();
    expect(textOf(opened)).toBe(THEME);
  });

  it('makes no step when the file says it already', () => {
    change(size(13));
    expect(change(size(13))).toEqual({ done: true });
    opened.undo();
    expect(textOf(opened)).toBe(THEME);
  });

  it('says why it changes nothing', () => {
    expect(change({ kind: 'set-value', key: 'base.bananas', value: 1 })).toEqual({ refused: { reason: 'unknown-setting' } });
    expect(applyThemeEdit(opened.view, size(14), { isLive: false })).toEqual({ refused: { reason: 'not-connected' } });
    expect(textOf(opened)).toBe(THEME);
  });
});

it('changes nothing for a member who may only read', () => {
  const view = new EditorView({ state: EditorState.create({ doc: THEME, extensions: [EditorState.readOnly.of(true)] }) });
  expect(applyThemeEdit(view, size(14), { isLive: true })).toEqual({ refused: { reason: 'read-only' } });
  expect(view.state.doc.toString()).toBe(THEME);
});

describe('with a colleague in the same document', () => {
  it('plans against what the colleague just wrote', () => {
    const opened = openShared();
    opened.colleague?.(0, 'extends: default\n');
    applyThemeEdit(opened.view, size(14), { isLive: true });
    expect(textOf(opened)).toBe(`extends: default\n${withSize(14)}`);
  });

  it('keeps one movement one step, and the work of the colleague', () => {
    const opened = openShared();
    const drag = Symbol('drag');
    applyThemeEdit(opened.view, size(13), { isLive: true, adjustment: drag });
    opened.colleague?.(0, 'extends: default\n');
    applyThemeEdit(opened.view, size(14), { isLive: true, adjustment: drag });
    opened.undo();
    expect(textOf(opened)).toBe(`extends: default\n${THEME}`);
  });
});
