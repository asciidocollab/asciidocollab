import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { createFileDropHandler } from '@/lib/codemirror/editor-dom-handlers';
import { folderForImages, type FolderInSteps } from '@/lib/codemirror/image-folder';
import { projectOf } from './helpers/project-of';

/** Drops a file from the tree onto the editor, as the tree's drag payload carries it. */
function dropTreeFile(view: EditorView, path: string): void {
  const event = new Event('drop', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'dataTransfer', {
    value: { getData: (type: string) => (type === 'application/x-asciidoc-node' ? JSON.stringify({ path }) : '') },
  });
  view.contentDOM.dispatchEvent(event);
}

describe('createFileDropHandler', () => {
  let view: EditorView;

  const openWith = (doc: string, ...given: [FolderInSteps?]): void => {
    const parent = document.createElement('div');
    document.body.append(parent);
    view = new EditorView({
      state: EditorState.create({ doc, extensions: [createFileDropHandler(() => 'main.adoc', ...given)] }),
      parent,
    });
    // jsdom lays nothing out, so the drop lands at the caret.
    jest.spyOn(view, 'posAtCoords').mockReturnValue(null);
    view.dispatch({ selection: { anchor: view.state.doc.length } });
  };

  afterEach(() => {
    view.destroy();
    document.body.replaceChildren();
  });

  it('inserts the macro for a file a reference can name', () => {
    openWith('= Book\n');
    dropTreeFile(view, 'shots/pic.png');

    expect(view.state.doc.toString()).toBe('= Book\nimage::shots/pic.png[pic]');
  });

  it('inserts nothing for a name no reference can hold, and says why at the drop position', () => {
    openWith('= Book\n');
    dropTreeFile(view, 'shots/a%20b.png');

    expect(view.state.doc.toString()).toBe('= Book\n');
    const notice = document.querySelector('[role="status"]');
    expect(notice?.textContent).toContain('No document can refer to shots/a%20b.png');

    view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(document.querySelector('[role="status"]')).toBeNull();
  });

  it('writes the target against the imagesdir in effect where the file lands', () => {
    // As Asciidoctor renders it: the project's imagesdir render option, replaced by `:imagesdir: a`
    // above the drop point; the `:imagesdir: c` below it does not reach the dropped macro.
    const doc = ':imagesdir: a\n\n\n:imagesdir: c\n';
    const project = projectOf({ 'main.adoc': doc }, { attributes: { imagesdir: 'proj' } });
    openWith(doc, folderForImages(() => project));
    view.dispatch({ selection: { anchor: ':imagesdir: a\n\n'.length } });

    dropTreeFile(view, 'a/pic.png');

    expect(view.state.doc.toString()).toBe(':imagesdir: a\n\nimage::pic.png[pic]\n:imagesdir: c\n');
  });

  it('writes the target at once in a long document, whose folder is found in many steps', () => {
    openWith('= Book\n', function* () {
      for (let step = 0; step < 1000; step++) yield;
      return 'a';
    });
    dropTreeFile(view, 'a/pic.png');
    expect(view.state.doc.toString()).toBe('= Book\nimage::pic.png[pic]');
  });
});
