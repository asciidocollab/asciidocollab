import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from 'y-protocols/awareness';
import { awarenessIdTakenMessage } from '@asciidocollab/shared';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { collabExtensions, COLLAB_YTEXT_KEY } from '@/components/editor/editor-collab-extensions';
import { keepOwnAwarenessId, type AwarenessChanges } from '@/lib/collab/own-awareness-id';
import { FakeCollabProvider } from '../../helpers/fake-collab-provider';

// The remote-caret widget embeds a DiceBear avatar; stub the generator so this suite stays in jsdom
// (real DiceBear needs structuredClone) and the avatar is queryable.
jest.mock('@/lib/avatar-svg', () => ({
  buildAvatarSvg: (avatarKey: string | null, name: string) => `<svg data-testid="stub-avatar" data-name="${name}"></svg>`,
}));

function mountCollabEditor(doc: Y.Doc, awareness: Awareness) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const view = new EditorView({
    // B3: collab editor mounts with an EMPTY doc; content arrives via Yjs.
    state: EditorState.create({ doc: '', extensions: [collabExtensions(doc, awareness, 'document-1')] }),
    parent,
  });
  return view;
}

describe('collabExtensions', () => {
  test('mounts empty and is populated from the bound Y.Text("codemirror")', () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const view = mountCollabEditor(doc, awareness);

    expect(view.state.doc.toString()).toBe('');

    // A remote (Yjs-origin) insertion flows into the editor without REST seeding.
    doc.getText(COLLAB_YTEXT_KEY).insert(0, '= Hello from Yjs');
    expect(view.state.doc.toString()).toBe('= Hello from Yjs');

    view.destroy();
    awareness.destroy();
    doc.destroy();
  });

  test('local editor edits propagate into the shared Y.Text', () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const view = mountCollabEditor(doc, awareness);

    view.dispatch({ changes: { from: 0, insert: 'typed locally' } });
    expect(doc.getText(COLLAB_YTEXT_KEY).toString()).toBe('typed locally');

    view.destroy();
    awareness.destroy();
    doc.destroy();
  });

  test("draws a remote peer's caret with their avatar, then clears it when they leave", () => {
    const doc = new Y.Doc();
    const awareness = new Awareness(doc);
    const view = mountCollabEditor(doc, awareness);
    const ytext = doc.getText(COLLAB_YTEXT_KEY);
    ytext.insert(0, 'hello world');

    // Inject another client's selection (relative positions resolve against the shared text). Emitting
    // the awareness change drives yCollab's stock remote-selections plugin to dispatch a transaction,
    // which is what repaints our carets — no separate awareness listener of our own (that would re-enter
    // an in-progress update). So the caret appears synchronously after the emit.
    const remoteId = doc.clientID + 1;
    awareness.states.set(remoteId, {
      user: { color: '#8a5cff', name: 'Ada', avatarKey: 'bottts:2', colorLight: '#8a5cff33' },
      cursor: {
        anchor: Y.createRelativePositionFromTypeIndex(ytext, 2),
        head: Y.createRelativePositionFromTypeIndex(ytext, 6),
      },
    });
    awareness.emit('change', [{ added: [remoteId], updated: [], removed: [] }, 'local']);

    const caret = view.dom.querySelector<HTMLElement>('.cm-remoteCaret');
    expect(caret).not.toBeNull();
    expect(caret!.style.getPropertyValue('--remote-color')).toBe('#8a5cff');
    expect(caret!.querySelector('.cm-remoteCaret-name')?.textContent).toBe('Ada');
    expect(caret!.querySelector('.cm-remoteCaret-avatar svg')).not.toBeNull();

    // The peer disconnects → the caret is repainted away on the next awareness change.
    awareness.states.delete(remoteId);
    awareness.emit('change', [{ added: [], updated: [], removed: [remoteId] }, 'local']);
    expect(view.dom.querySelector('.cm-remoteCaret')).toBeNull();

    view.destroy();
    awareness.destroy();
    doc.destroy();
  });
});

/** What somebody publishes about themselves. */
const identity = (name: string) => ({ name, userId: name, color: '#8a5cff', colorLight: '#8a5cff33', avatarKey: null });

/** Makes Yjs give `doc` a new client id: another client writes under its present one. */
function clashWith(doc: Y.Doc): void {
  const other = new Y.Doc();
  Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
  other.clientID = doc.clientID;
  other.getText(COLLAB_YTEXT_KEY).insert(0, 'somebody else. ');
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(other), 'remote');
  other.destroy();
}

describe('an editor somebody types in while its client id changes', () => {
  test.each([
    ['Yjs sees its id used by another client', (provider: FakeCollabProvider) => clashWith(provider.document)],
    ['the server says that its id is taken', (provider: FakeCollabProvider) => provider.tell(awarenessIdTakenMessage(provider.awareness.clientID))],
  ])('goes on drawing the carets of the others when %s', (_case, changeId) => {
    const doc = new Y.Doc();
    const provider = new FakeCollabProvider('room', doc);
    const { awareness } = provider;
    const peerDoc = new Y.Doc();
    const peer = new Awareness(peerDoc);
    const sent = new Map<number, unknown[]>();
    awareness.on('update', ({ added, updated, removed }: AwarenessChanges, origin: unknown) => {
      if (origin === 'remote') return;
      const changed = [...added, ...updated, ...removed];
      for (const clientId of changed) sent.set(clientId, [...(sent.get(clientId) ?? []), awareness.getStates().get(clientId) ?? null]);
      applyAwarenessUpdate(peer, encodeAwarenessUpdate(awareness, changed), 'remote');
    });
    peer.on('update', (_changes: AwarenessChanges, origin: unknown) => {
      if (origin === 'local') applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [peer.clientID]), 'remote');
    });
    const stop = keepOwnAwarenessId(doc, awareness, provider);
    const crashes: unknown[] = [];
    const parent = document.createElement('div');
    document.body.append(parent);
    const view = new EditorView({
      state: EditorState.create({
        extensions: [collabExtensions(doc, awareness, 'document-1'), EditorView.exceptionSink.of((error) => { crashes.push(error); })],
      }),
      parent,
    });
    awareness.setLocalStateField('user', identity('Ada'));
    view.focus();
    view.dispatch({ changes: { from: 0, insert: 'hello world' }, selection: { anchor: 5 } });
    expect(view.hasFocus).toBe(true);
    expect(awareness.getLocalState()).toHaveProperty('cursor.head');
    const before = awareness.clientID;
    sent.clear();

    changeId(provider);

    expect(awareness.clientID).not.toBe(before);
    expect(doc.clientID).toBe(awareness.clientID);
    expect(crashes).toEqual([]);
    expect(sent.get(before)).toEqual([{}, null]);
    // The peer sees Ada once, with her caret, and she does not see herself.
    const shown = [...peer.getStates()].filter(([, state]) => 'user' in state);
    expect(shown).toEqual([[awareness.clientID, expect.objectContaining({ user: identity('Ada') })]]);
    expect(peer.getStates().get(awareness.clientID)).toHaveProperty('cursor.head');
    expect(view.dom.querySelectorAll('.cm-remoteCaret, .cm-ySelectionCaret')).toHaveLength(0);

    // The caret of the peer appears, and follows.
    Y.applyUpdate(peerDoc, Y.encodeStateAsUpdate(doc));
    const caretOfPeerAt = (index: number): string | null | undefined => {
      const place = Y.createRelativePositionFromTypeIndex(peerDoc.getText(COLLAB_YTEXT_KEY), index);
      peer.setLocalState({ user: identity('Bob'), cursor: { anchor: place, head: place } });
      const caret = view.dom.querySelector('.cm-remoteCaret');
      // The text between the start of the line and the caret, without the names on the carets before it.
      return caret && view.state.doc.sliceString(0, view.posAtDOM(caret));
    };
    const text = view.state.doc.toString();
    expect(caretOfPeerAt(2)).toBe(text.slice(0, 2));
    expect(caretOfPeerAt(7)).toBe(text.slice(0, 7));
    expect(view.dom.querySelectorAll('.cm-ySelectionCaret')).toHaveLength(1);
    expect(crashes).toEqual([]);

    stop();
    view.destroy();
    parent.remove();
    for (const thing of [awareness, peer, doc, peerDoc]) thing.destroy();
  });
});
