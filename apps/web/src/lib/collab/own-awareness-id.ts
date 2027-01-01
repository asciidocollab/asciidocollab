import type * as Y from 'yjs';
import { Awareness, removeAwarenessStates } from 'y-protocols/awareness';
import { AWARENESS_STILL_THERE, takenAwarenessId } from '@asciidocollab/shared';

/** The ids an awareness update added, changed and removed. */
export interface AwarenessChanges {
  /** Client ids that had no state before this update. */
  added: number[];
  /** Client ids whose state this update replaced. */
  updated: number[];
  /** Client ids whose state this update dropped. */
  removed: number[];
}

/** The part of a y-protocols `Awareness` this module moves to another client id. */
export interface MovableAwareness {
  /** The id this client publishes its state under; reassigned when it moves. */
  clientID: number;
  /**
   * Reads the state this client publishes.
   *
   * @returns The state, or null when it publishes none.
   */
  getLocalState(): Record<string, unknown> | null;
  /**
   * Publishes a state under the current id.
   *
   * @param state - The state, or null to publish none.
   */
  setLocalState(state: Record<string, unknown> | null): void;
  /**
   * Subscribes to the awareness `update` event.
   *
   * @param event - Always `update`.
   * @param handler - Called with the changed ids and the origin of the change.
   */
  on(event: 'update', handler: (changes: AwarenessChanges, origin: unknown) => void): void;
  /**
   * Unsubscribes a handler.
   *
   * @param event - Always `update`.
   * @param handler - The handler to remove.
   */
  off(event: 'update', handler: (changes: AwarenessChanges, origin: unknown) => void): void;
}

/** A message from the server, the document in step with it again, or the connection closed. */
export type AwarenessIdEvent = 'stateless' | 'synced' | 'close';

/** The provider events this module listens to. */
export interface AwarenessIdEvents {
  /**
   * Subscribes to a provider event.
   *
   * @param event - The event to listen for.
   * @param handler - Called with the event payload.
   * @returns Anything; ignored.
   */
  on(event: AwarenessIdEvent, handler: (payload?: unknown) => void): unknown;
  /**
   * Unsubscribes a handler.
   *
   * @param event - The event it was subscribed to.
   * @param handler - The handler to remove.
   * @returns Anything; ignored.
   */
  off(event: AwarenessIdEvent, handler: (payload?: unknown) => void): unknown;
}

/** The origin of the removal of the state left under an id this client moved away from. */
const MOVED_AWAY = 'own-awareness-id-moved';

/** A random client id, as Yjs draws them: a 32-bit unsigned integer. */
function freshClientId(): number {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

/**
 * Empties the state under an id this client moved away from, for the server. A removal counts only on the
 * connection the server knows the id from, which just after a reconnect is still the former one. An empty
 * state is taken from the present one, and makes the id its own there.
 *
 * It is no `change`, only an `update`, which is what the provider sends: the removal that follows is the
 * change for everything that draws the clients.
 */
function sendEmptyState(awareness: Awareness, clientId: number): void {
  const clock = awareness.meta.get(clientId)?.clock ?? 0;
  awareness.states.set(clientId, {});
  awareness.meta.set(clientId, { clock: clock + 1, lastUpdated: Date.now() });
  awareness.emit('update', [{ added: [], updated: [clientId], removed: [] }, MOVED_AWAY]);
}

/**
 * Keeps this client's awareness under an id that is its own, for as long as the connection lives. A
 * client id is not secret, so another member can publish under it, and the collab server binds an id to
 * the first user who publishes under it; Yjs, for its part, gives the document a new id when it sees
 * its own used by someone else. So the awareness moves to a fresh id, taking the state it published with
 * it, when:
 *
 * - the server says its id belongs to another user;
 * - a peer's state arrives under its id, which would otherwise replace its own;
 * - Yjs changes the document's id, which the provider and the editor take as this client's id.
 *
 * It takes its state away from the id it leaves, so that peers draw it once. The server passes that on
 * when the id is still this client's there, as after Yjs changed it, and refuses it otherwise.
 *
 * It also republishes the state each time the document is in step with the server again: the server
 * keeps the last clock it saw from this client, so a state resent unchanged after a reconnect would be
 * ignored, and peers would not see this client until its next change. The other way round it is the same:
 * the provider drops the peers when the connection closes but keeps their last clocks, so the states the
 * server sends on reconnecting would be ignored. Those clocks are forgotten with the peers.
 *
 * It renews the state, for peers give up a client that is silent for thirty seconds:
 *
 * - when the server asks, since the timer of y-protocols is too slow in a page in the background;
 * - when the server says that this client is gone, which then is not true;
 * - when the page is shown again. Leaving a page removes the state, also when the browser keeps the page.
 *
 * @param document - The Yjs document whose client id the awareness follows.
 * @param awareness - The provider's awareness.
 * @param provider - The provider, for the server's messages and its sync events.
 * @returns A function that stops it.
 */
export function keepOwnAwarenessId(document: Y.Doc, awareness: MovableAwareness, provider: AwarenessIdEvents): () => void {
  let own = awareness.getLocalState();

  /** Publishes the state under `clientId` instead. */
  const moveTo = (clientId: number): void => {
    const previous = awareness.clientID;
    if (clientId === previous) return;
    const state = own;
    // Unless a peer's state has replaced it, what is under the old id is this client's own.
    const ownStateThere = state !== null && awareness.getLocalState() === state;
    // First of all: while the two ids differ, the editor takes a change of this client for one of a peer, and
    // answers it in the middle of its own update.
    awareness.clientID = clientId;
    if (ownStateThere && awareness instanceof Awareness) sendEmptyState(awareness, previous);
    if (state !== null) {
      // A new id's first state carries clock 0, which every peer ignores; the second one counts.
      awareness.setLocalState({});
      awareness.setLocalState(state);
    }
    // Left behind, this client's own state would be drawn as a peer's; a peer's state stays.
    if (ownStateThere && awareness instanceof Awareness) removeAwarenessStates(awareness, [previous], MOVED_AWAY);
  };

  const renew = (): void => {
    document.clientID = freshClientId();
    moveTo(document.clientID);
  };

  const publishAgain = (): void => {
    if (own !== null) awareness.setLocalState({ ...own });
  };

  const onUpdate = ({ added, updated, removed }: AwarenessChanges, origin: unknown): void => {
    if (origin === 'local') {
      own = awareness.getLocalState();
      return;
    }
    if ([...added, ...updated].includes(awareness.clientID)) renew();
    // A removal by this page itself leaves no state; one from the server leaves it, and peers have lost it.
    else if (removed.includes(awareness.clientID) && awareness.getLocalState() !== null) publishAgain();
  };
  const onStateless = (event?: unknown): void => {
    if (typeof event !== 'object' || event === null || !('payload' in event)) return;
    if (event.payload === AWARENESS_STILL_THERE) publishAgain();
    // A refusal of an id this client has already left is old news.
    if (takenAwarenessId(event.payload) === awareness.clientID) renew();
  };
  const onVisibilityChange = (): void => {
    if (globalThis.document.visibilityState === 'visible') publishAgain();
  };
  const onClose = (): void => {
    if (!(awareness instanceof Awareness)) return;
    for (const clientId of awareness.meta.keys()) {
      if (!awareness.getStates().has(clientId) && clientId !== awareness.clientID) awareness.meta.delete(clientId);
    }
  };
  const onTransactionCleanup = (): void => {
    if (document.clientID !== awareness.clientID) moveTo(document.clientID);
  };

  awareness.on('update', onUpdate);
  provider.on('stateless', onStateless);
  provider.on('synced', publishAgain);
  provider.on('close', onClose);
  document.on('afterTransactionCleanup', onTransactionCleanup);
  globalThis.document.addEventListener('visibilitychange', onVisibilityChange);
  return () => {
    awareness.off('update', onUpdate);
    provider.off('stateless', onStateless);
    provider.off('synced', publishAgain);
    provider.off('close', onClose);
    document.off('afterTransactionCleanup', onTransactionCleanup);
    globalThis.document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
