import { act, renderHook } from '@testing-library/react';
import { history } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { collabExtensions } from '@/components/editor/editor-collab-extensions';
import { useEditorUndo } from '@/hooks/use-editor-undo';
import { COLLAB_YTEXT_KEY } from '@/lib/editor-config';

const insert = (view: EditorView, text: string) => view.dispatch({ changes: { from: 0, insert: text } });

it('has nothing to undo before there is an editor', () => {
  const { result } = renderHook(() => useEditorUndo(null, ''));
  expect(result.current).toMatchObject({ canUndo: false, canRedo: false });
  expect(() => [result.current.undo(), result.current.redo()]).not.toThrow();
});

it('goes back and forth in the history of the editor', () => {
  const view = new EditorView({ extensions: [history()] });
  const { result, rerender } = renderHook(() => useEditorUndo(view, view.state.doc.toString()));
  expect(result.current).toMatchObject({ canUndo: false, canRedo: false });
  insert(view, 'a');
  rerender();
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
  result.current.undo();
  rerender();
  expect(view.state.doc.toString()).toBe('');
  expect(result.current).toMatchObject({ canUndo: false, canRedo: true });
  result.current.redo();
  expect(view.state.doc.toString()).toBe('a');
  view.destroy();
});

it('takes back the own changes in a shared document and not those of somebody else', () => {
  const doc = new Y.Doc();
  const text = doc.getText(COLLAB_YTEXT_KEY);
  const view = new EditorView({ extensions: collabExtensions(doc, new Awareness(doc), 'state') });
  const { result, unmount } = renderHook(() => useEditorUndo(view, ''));
  act(() => text.insert(0, 'theirs '));
  expect(result.current.canUndo).toBe(false);
  act(() => insert(view, 'mine '));
  expect(result.current).toMatchObject({ canUndo: true, canRedo: false });
  act(() => result.current.undo());
  expect(text.toString()).toBe('theirs ');
  expect(result.current).toMatchObject({ canUndo: false, canRedo: true });
  act(() => result.current.redo());
  expect(text.toString()).toBe('mine theirs ');
  unmount();
  view.destroy();
});
