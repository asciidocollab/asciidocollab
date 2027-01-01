/* @jest-environment jsdom */
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { AWARENESS_STILL_THERE, awarenessIdTakenMessage } from '@asciidocollab/shared';
import { keepOwnAwarenessId, type AwarenessIdEvent, type AwarenessIdEvents } from '@/lib/collab/own-awareness-id';

/** A provider that emits what the test tells it to. */
function fakeProvider(): AwarenessIdEvents & { emit(event: AwarenessIdEvent, payload?: unknown): void } {
  const handlers = new Map<string, Set<(payload?: unknown) => void>>();
  return {
    on(event, handler) {
      const set = handlers.get(event) ?? new Set();
      set.add(handler);
      handlers.set(event, set);
    },
    off(event, handler) {
      handlers.get(event)?.delete(handler);
    },
    emit(event, payload) {
      for (const handler of handlers.get(event) ?? []) handler(payload);
    },
  };
}

const ada = { user: { userId: 'u-ada', name: 'Ada' } };

/** The page comes to the front, or goes to the back. */
function showPage(visibilityState: DocumentVisibilityState): void {
  jest.spyOn(globalThis.document, 'visibilityState', 'get').mockReturnValue(visibilityState);
  globalThis.document.dispatchEvent(new Event('visibilitychange'));
}

describe('keepOwnAwarenessId', () => {
  let document: Y.Doc;
  let awareness: Awareness;
  let provider: ReturnType<typeof fakeProvider>;
  let stop: () => void;
  /** A peer that receives, through the server, every update this client sends. */
  let peer: Awareness;
  /** The states this client sent under each id. */
  let sent: Map<number, unknown[]>;
  /** What a test creates besides, destroyed after it whether it passes or not. */
  let created: Array<{ destroy(): void }>;

  /** Keeps `thing` for destruction after the test. */
  function made<T extends { destroy(): void }>(thing: T): T {
    created.push(thing);
    return thing;
  }

  beforeEach(() => {
    document = new Y.Doc();
    awareness = new Awareness(document);
    peer = new Awareness(new Y.Doc());
    sent = new Map();
    created = [];
    // As the collab server relays: what this client publishes, and that it is gone from an id of its own.
    awareness.on('update', ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === 'remote') return;
      const relayed = [...added, ...updated, ...removed];
      for (const clientId of relayed) sent.set(clientId, [...(sent.get(clientId) ?? []), awareness.getStates().get(clientId) ?? null]);
      applyAwarenessUpdate(peer, encodeAwarenessUpdate(awareness, relayed), 'relay');
    });
    provider = fakeProvider();
    stop = keepOwnAwarenessId(document, awareness, provider);
    awareness.setLocalState(ada);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    for (const thing of created.splice(0)) thing.destroy();
    stop();
    awareness.destroy();
    peer.destroy();
    document.destroy();
  });

  /** The states the peer draws: those that carry a user. */
  function drawnByPeer(): Map<number, unknown> {
    return new Map([...peer.getStates()].filter(([, state]) => 'user' in state));
  }

  test('moves to a fresh id, with its state, when the server says its id belongs to another user', () => {
    const before = awareness.clientID;

    provider.emit('stateless', { payload: awarenessIdTakenMessage(before) });

    expect(awareness.clientID).not.toBe(before);
    expect(document.clientID).toBe(awareness.clientID);
    expect(awareness.getLocalState()).toEqual(ada);
    expect(drawnByPeer().get(awareness.clientID)).toEqual(ada);
    expect(awareness.getStates().has(before)).toBe(false);
    // Nothing more is shown under the old id; the server refuses what is said about it.
    expect(sent.get(before)).toEqual([ada, {}, null]);
  });

  test('moves once for several refusals of the same id', () => {
    const before = awareness.clientID;
    provider.emit('stateless', { payload: awarenessIdTakenMessage(before) });
    const moved = awareness.clientID;

    provider.emit('stateless', { payload: awarenessIdTakenMessage(before) });

    expect(awareness.clientID).toBe(moved);
  });

  test('ignores a refusal of another id, and any other message from the server', () => {
    const before = awareness.clientID;
    provider.emit('stateless', { payload: awarenessIdTakenMessage(before + 1) });
    provider.emit('stateless', { payload: 'something else' });
    provider.emit('stateless', 'not an event');
    expect(awareness.clientID).toBe(before);
  });

  test("moves to a fresh id, keeping its own state, when a peer's state arrives under its id", () => {
    const before = awareness.clientID;
    const squatter = made(new Awareness(made(new Y.Doc())));
    squatter.clientID = before;
    for (let tick = 0; tick < 5; tick += 1) squatter.setLocalState({ user: { userId: 'u-eve', name: `Eve ${tick}` } });

    applyAwarenessUpdate(awareness, encodeAwarenessUpdate(squatter, [before]), 'remote');

    expect(awareness.clientID).not.toBe(before);
    expect(awareness.getLocalState()).toEqual(ada);
    // The state under the old id is the peer's now, and still drawn.
    expect(awareness.getStates().get(before)).toEqual({ user: { userId: 'u-eve', name: 'Eve 4' } });
  });

  test('follows the document when Yjs gives it a new id after seeing its own used by another client', () => {
    document.getText('codemirror').insert(0, 'mine');
    // Another document writing under this document's id, further than this one has: Yjs sees a clash.
    const other = made(new Y.Doc());
    other.clientID = document.clientID;
    other.getText('codemirror').insert(0, 'somebody else');
    const before = document.clientID;

    Y.applyUpdate(document, Y.encodeStateAsUpdate(other));

    expect(document.clientID).not.toBe(before);
    expect(awareness.clientID).toBe(document.clientID);
    // Peers draw it once, under the new id.
    expect(drawnByPeer()).toEqual(new Map([[awareness.clientID, ada]]));
    expect(peer.getStates().has(before)).toBe(false);
    expect(awareness.getStates().has(before)).toBe(false);
  });

  test('empties the id it leaves before it is gone from it, as the server may still know the id from a former connection', () => {
    const before = document.clientID;
    document.clientID = before + 1;
    document.getText('codemirror').insert(0, 'mine');

    expect(awareness.clientID).toBe(before + 1);
    expect(sent.get(before)).toEqual([ada, {}, null]);
    expect(drawnByPeer()).toEqual(new Map([[awareness.clientID, ada]]));
  });

  test('is drawn once by peers however many times Yjs changes its id', () => {
    for (let clash = 0; clash < 4; clash += 1) {
      document.getText('codemirror').insert(0, 'mine');
      const other = made(new Y.Doc());
      other.clientID = document.clientID;
      other.getText('codemirror').insert(0, 'somebody else, further along');
      Y.applyUpdate(document, Y.encodeStateAsUpdate(other));
    }

    expect(drawnByPeer()).toEqual(new Map([[awareness.clientID, ada]]));
  });

  test('republishes its state at a new clock each time the document is in step again', () => {
    const changes: number[][] = [];
    peer.on('update', ({ updated }: { updated: number[] }) => { changes.push(updated); });

    provider.emit('synced', { state: true });

    expect(changes).toEqual([[awareness.clientID]]);
  });

  test('sees its peers at once when it connects again, at the clock they had', () => {
    const bob = { user: { userId: 'u-bob', name: 'Bob' } };
    peer.setLocalState(bob);
    const snapshot = (): Uint8Array => encodeAwarenessUpdate(peer, [peer.clientID]);
    applyAwarenessUpdate(awareness, snapshot(), 'remote');
    expect(awareness.getStates().get(peer.clientID)).toEqual(bob);

    // The provider does this before it says that the connection closed.
    removeAwarenessStates(awareness, [peer.clientID], 'remote');
    provider.emit('close', { event: { code: 1006, reason: '' } });
    expect(awareness.getLocalState()).toEqual(ada);
    applyAwarenessUpdate(awareness, snapshot(), 'remote');

    expect(awareness.getStates().get(peer.clientID)).toEqual(bob);
  });

  test('renews its state when the server asks whether it is still there', () => {
    provider.emit('stateless', { payload: AWARENESS_STILL_THERE });
    expect(sent.get(awareness.clientID)).toEqual([ada, ada]);
  });

  test('stays with its peers when the server gives it up after a long silence', () => {
    removeAwarenessStates(peer, [awareness.clientID], 'timeout');

    applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [awareness.clientID]), 'remote');

    expect(drawnByPeer()).toEqual(new Map([[awareness.clientID, ada]]));
  });

  test('is there again when the browser shows a page that it kept after it was left', () => {
    // What the provider does when the page goes.
    removeAwarenessStates(awareness, [awareness.clientID], 'page hide');
    expect(drawnByPeer().size).toBe(0);
    showPage('hidden');
    expect(drawnByPeer().size).toBe(0);

    showPage('visible');

    expect(drawnByPeer()).toEqual(new Map([[awareness.clientID, ada]]));
  });

  test('publishes nothing by itself while it has no state', () => {
    awareness.setLocalState(null);
    provider.emit('synced', { state: true });
    provider.emit('stateless', { payload: AWARENESS_STILL_THERE });
    showPage('visible');
    expect(awareness.getLocalState()).toBeNull();
  });

  test('does nothing once stopped', () => {
    stop();
    const before = awareness.clientID;
    provider.emit('stateless', { payload: awarenessIdTakenMessage(before) });
    provider.emit('stateless', { payload: AWARENESS_STILL_THERE });
    showPage('visible');
    expect(awareness.clientID).toBe(before);
    expect(sent.get(before)).toEqual([ada]);
  });
});
