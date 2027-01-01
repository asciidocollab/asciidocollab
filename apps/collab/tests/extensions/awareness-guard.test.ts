import pino from 'pino';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { HocuspocusProvider } from '@hocuspocus/provider';
import { OutgoingMessage, type Extension, type Server } from '@hocuspocus/server';
import { AgentGrantId, FileNodeId, ProjectId, YjsStateId, type SystemSettingRepository } from '@asciidocollab/domain';
import { COLLAB_TEXT_NAME, awarenessIdTakenMessage, colorForUser, presenceRoomName } from '@asciidocollab/shared';
import { createCollabServer } from '../../src/server.js';
import { AgentPresenceExtension, AwarenessAgentPresencePublisher } from '../../src/agent-presence.js';
import { CLIENT_ID_BINDING_MS, ID_KEPT_MS } from '../../src/extensions/awareness-guard.js';
import { waitUntil } from '../helpers/wait-until.js';

const ROOM = '550e8400-e29b-41d4-a716-446655440001/550e8400-e29b-41d4-a716-446655440002';
const PRESENCE = presenceRoomName('550e8400-e29b-41d4-a716-446655440001');
const NODE = '550e8400-e29b-41d4-a716-446655440006';
const ADA = '550e8400-e29b-41d4-a716-446655440003';
const BOB = '550e8400-e29b-41d4-a716-446655440004';
const EVE = '550e8400-e29b-41d4-a716-446655440005';
/** May read the document but not change it. */
const VIC = '550e8400-e29b-41d4-a716-446655440007';

const userOf = (userId: string, name: string) => ({ userId, name, ...colorForUser(userId), avatarKey: null });
const endOfText = { type: null, tname: COLLAB_TEXT_NAME, item: null, assoc: 0 };

/** Signs a connection in as the user its token names, read-only in a presence room, as the real auth hook does. */
const signIn: Extension = {
  async onAuthenticate({ token, context, documentName, connectionConfig }) {
    context.userId = token;
    if (documentName === PRESENCE || token === VIC) connectionConfig.readOnly = true;
  },
};

/** A state as a peer receives it: plain data, without the class of a `Y.RelativePosition`. */
const onTheWire = (state: object): unknown => structuredClone(state);

/** The client id under which `peer` sees an assistant. */
const assistantIn = (peer: HocuspocusProvider) =>
  [...(peer.awareness?.getStates() ?? [])].find(([, state]) => 'sessionId' in state)?.[0];

// The guard is not passed in: createCollabServer adds it to every server, and these tests prove it.
describe('the awareness guard on a running collab server', () => {
  let server: Server;
  let assistants: AwarenessAgentPresencePublisher;
  const providers: HocuspocusProvider[] = [];
  const forged: Awareness[] = [];
  /** The number of awareness updates the server has handled from each user. */
  let handled: Map<unknown, number>;
  /** The guard's clock, moved by hand. */
  let clock: number;

  beforeEach(async () => {
    handled = new Map();
    clock = 0;
    const count: Extension = {
      async beforeHandleAwareness({ context }) {
        handled.set(context?.userId, (handled.get(context?.userId) ?? 0) + 1);
      },
    };
    const settings: SystemSettingRepository = { get: async () => '30', set: async () => {} };
    assistants = new AwarenessAgentPresencePublisher(() => server.hocuspocus);
    const extensions = [signIn, count, new AgentPresenceExtension(assistants)];
    const config = { port: 0, maxPayloadBytes: 1024 * 1024, logger: pino({ level: 'silent' }), now: () => clock };
    server = await createCollabServer(config, extensions, settings);
    server.configuration.quiet = true;
    server.configuration.stopOnSignals = false;
    await server.listen();
  });

  afterEach(async () => {
    for (const provider of providers.splice(0)) provider.destroy();
    for (const awareness of forged.splice(0)) awareness.destroy();
    await assistants.close();
    await server.destroy();
  });

  /** Opens a room as `userId`, once its first awareness update has been handled, with an optional client id. */
  async function join(userId: string, room = ROOM, clientId?: number): Promise<HocuspocusProvider> {
    const document = new Y.Doc();
    if (clientId !== undefined) document.clientID = clientId;
    const before = handled.get(userId) ?? 0;
    const provider = new HocuspocusProvider({ url: `ws://127.0.0.1:${server.address.port}`, name: room, document, token: userId });
    providers.push(provider);
    await waitUntil(() => provider.isSynced && (handled.get(userId) ?? 0) > before);
    return provider;
  }

  /** Every state `peer` receives for `clientId` from now on. */
  function received(peer: HocuspocusProvider, clientId: number): unknown[] {
    const states: unknown[] = [];
    peer.awareness?.on('change', () => {
      const state = peer.awareness?.getStates().get(clientId);
      if (state) states.push(onTheWire(state));
    });
    return states;
  }

  /** Waits until `peer` holds `state` for `clientId`. */
  async function holds(peer: HocuspocusProvider, clientId: number, state: object): Promise<void> {
    const expected = JSON.stringify(onTheWire(state));
    await waitUntil(() => JSON.stringify(peer.awareness?.getStates().get(clientId)) === expected);
  }

  it('relays the state a client publishes, a cursor inside the text included', async () => {
    const ada = await join(ADA);
    const bob = await join(BOB);
    const text = ada.document.getText(COLLAB_TEXT_NAME);
    text.insert(0, 'hello world');
    // Exactly what y-codemirror publishes: the RelativePosition objects themselves.
    const state = {
      user: userOf(ADA, 'Ada'),
      cursor: { anchor: Y.createRelativePositionFromTypeIndex(text, 2), head: Y.createRelativePositionFromTypeIndex(text, 7, -1) },
    };

    ada.awareness?.setLocalState(state);

    await holds(bob, ada.document.clientID, state);
  });

  it.each([
    ['names another user', { user: userOf(BOB, 'Bob') }],
    ['carries CSS in a colour', { user: { ...userOf(EVE, 'Eve'), color: 'red; position: fixed; inset: 0' } }],
    ["carries another user's colour", { user: { ...userOf(EVE, 'Eve'), color: colorForUser(ADA).color, colorLight: colorForUser(ADA).colorLight } }],
    ['carries a name past 100 characters', { user: userOf(EVE, 'e'.repeat(101)) }],
    ['carries a cursor y-codemirror cannot resolve', { user: userOf(EVE, 'Eve'), cursor: { anchor: { ...endOfText, tname: 'nope' }, head: endOfText } }],
    ['carries a cursor but no identity', { cursor: { anchor: endOfText, head: endOfText } }],
  ])('never relays a state that %s', async (_case, state) => {
    const bob = await join(BOB);
    const eve = await join(EVE);
    const seen = received(bob, eve.document.clientID);

    eve.awareness?.setLocalState(state);
    // Sent after the bad state on the same socket, so once Bob has it the bad one has been handled.
    const own = { user: userOf(EVE, 'Eve') };
    eve.awareness?.setLocalState(own);

    await holds(bob, eve.document.clientID, own);
    expect(seen).not.toContainEqual(onTheWire(state));
  });

  it('never lets another user publish under the client id of one who is still there', async () => {
    const ada = await join(ADA);
    const bob = await join(BOB);
    const adaState = { user: userOf(ADA, 'Ada') };
    ada.awareness?.setLocalState(adaState);
    await holds(bob, ada.document.clientID, adaState);
    const seen = received(bob, ada.document.clientID);

    const eve = await join(EVE, ROOM, ada.document.clientID);
    const before = handled.get(EVE) ?? 0;
    eve.awareness?.setLocalState({ user: userOf(EVE, 'Eve as Ada') });
    await waitUntil(() => (handled.get(EVE) ?? 0) > before);
    // An empty state under the id would take Ada off everyone's screen.
    eve.awareness?.setLocalState({});
    await waitUntil(() => (handled.get(EVE) ?? 0) > before + 1);

    expect(seen).toEqual([]);
    expect(bob.awareness?.getStates().get(ada.document.clientID)).toEqual(adaState);
  });

  it("keeps a client's id for its user while it is away, so it is still itself when it reconnects", async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const adaId = ada.document.clientID;
    const adaState = { user: userOf(ADA, 'Ada') };
    ada.awareness?.setLocalState(adaState);
    await holds(bob, adaId, adaState);
    await ada.disconnect();
    await waitUntil(() => !bob.awareness?.getStates().has(adaId));
    const seen = received(bob, adaId);

    // While Ada is away, Eve publishes under her id with a clock ahead of hers: relayed, it would also
    // overwrite Ada's own state when she reconnects.
    const eve = await join(EVE, ROOM, adaId);
    const before = handled.get(EVE) ?? 0;
    for (let tick = 0; tick < 20; tick += 1) eve.awareness?.setLocalState({ user: userOf(EVE, `Eve ${tick}`) });
    await waitUntil(() => (handled.get(EVE) ?? 0) >= before + 20);

    const handledFromAda = handled.get(ADA) ?? 0;
    await ada.connect();
    await waitUntil(() => ada.isSynced && (handled.get(ADA) ?? 0) > handledFromAda);
    expect(ada.awareness?.getLocalState()).toEqual(adaState);

    // Peers take her back at her next change (Yjs ignores a resent clock); it still names her.
    const moved = { user: userOf(ADA, 'Ada'), cursor: { anchor: endOfText, head: endOfText } };
    ada.awareness?.setLocalState(moved);
    await holds(bob, adaId, moved);
    expect(seen.filter((state) => JSON.stringify(state).includes(EVE))).toEqual([]);
  });

  it('relays identities from one connection under no more than four client ids', async () => {
    const bob = await join(BOB);
    const eve = await join(EVE);
    eve.awareness?.setLocalState({ user: userOf(EVE, 'Eve') });
    await holds(bob, eve.document.clientID, { user: userOf(EVE, 'Eve') });
    // Extra client ids forwarded through Eve's one connection, as a modified client could send them.
    for (let index = 0; index < 6; index += 1) forge(eve, 1000 + index, { user: userOf(EVE, `Eve ${index}`) });
    const again = { user: userOf(EVE, 'Eve again') };
    eve.awareness?.setLocalState(again);

    await holds(bob, eve.document.clientID, again);
    const eves = [...(bob.awareness?.getStates().values() ?? [])].filter((state) => JSON.stringify(state).includes(EVE));
    expect(eves).toHaveLength(4);
  });

  /** Forwards, through `via`'s connection, a state under a client id of its own choosing. */
  function forge(via: HocuspocusProvider, clientId: number, state: Record<string, unknown>): void {
    const awareness = forgedAwareness(clientId);
    awareness.setLocalState(state);
    send(via, awareness);
  }

  /** An awareness under a client id of the test's choosing, destroyed after the test. */
  function forgedAwareness(clientId: number): Awareness {
    const document = new Y.Doc();
    document.clientID = clientId;
    const awareness = new Awareness(document);
    forged.push(awareness);
    return awareness;
  }

  /** Forwards the current state of `awareness` through `via`'s connection. */
  function send(via: HocuspocusProvider, awareness: Awareness): void {
    if (via.awareness) applyAwarenessUpdate(via.awareness, encodeAwarenessUpdate(awareness, [awareness.clientID]), 'forged');
  }

  it('relays an empty state only under a client id its sender has published an identity under', async () => {
    const bob = await join(BOB);
    const eve = await join(EVE);
    for (let index = 0; index < 20; index += 1) forge(eve, 2000 + index, {});
    const own = { user: userOf(EVE, 'Eve') };
    eve.awareness?.setLocalState(own);

    await holds(bob, eve.document.clientID, own);
    expect([...(bob.awareness?.getStates().keys() ?? [])].filter((clientId) => clientId >= 2000 && clientId < 2020)).toEqual([]);
  });

  it("keeps a client's id bound to its user when the room is unloaded and loaded again", async () => {
    const ada = await join(ADA);
    const adaId = ada.document.clientID;
    ada.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await waitUntil(() => (handled.get(ADA) ?? 0) >= 2);
    ada.destroy();
    await waitUntil(() => !server.hocuspocus.documents.has(ROOM));

    const bob = await join(BOB);
    const seen = received(bob, adaId);
    const eve = await join(EVE, ROOM, adaId);
    const own = { user: userOf(EVE, 'Eve as Ada') };
    const before = handled.get(EVE) ?? 0;
    eve.awareness?.setLocalState(own);
    await waitUntil(() => (handled.get(EVE) ?? 0) > before);

    expect(seen).toEqual([]);
    expect(bob.awareness?.getStates().has(adaId)).toBe(false);
  });

  it('keeps the id of a client that goes on publishing, an emptied state included, past every sweep', async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const adaId = ada.document.clientID;
    ada.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await holds(bob, adaId, { user: userOf(ADA, 'Ada') });
    const seen = received(bob, adaId);

    // Her editor closed, her session goes on renewing an empty state while the clock passes the binding.
    for (let minute = 1; minute <= 12; minute += 1) {
      clock += 61_000;
      const before = handled.get(ADA) ?? 0;
      ada.awareness?.setLocalState({});
      await waitUntil(() => (handled.get(ADA) ?? 0) > before);
    }
    const eve = await join(EVE, ROOM, adaId);
    const before = handled.get(EVE) ?? 0;
    for (let tick = 0; tick < 20; tick += 1) eve.awareness?.setLocalState({ user: userOf(EVE, `Eve ${tick}`) });
    await waitUntil(() => (handled.get(EVE) ?? 0) >= before + 20);

    expect(seen.filter((state) => JSON.stringify(state).includes(EVE))).toEqual([]);
  });

  it('lets a client id go once its user has been away for longer than the binding lasts', async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const adaId = ada.document.clientID;
    ada.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await holds(bob, adaId, { user: userOf(ADA, 'Ada') });
    ada.destroy();
    await waitUntil(() => !bob.awareness?.getStates().has(adaId));

    clock += CLIENT_ID_BINDING_MS + 60_001;
    const eve = await join(EVE, ROOM, adaId);
    // Yjs takes a state only from a clock ahead of the last one it holds for the id, Ada's.
    for (let tick = 0; tick < 20; tick += 1) eve.awareness?.setLocalState({ user: userOf(EVE, `Eve ${tick}`) });
    const own = { user: userOf(EVE, 'Eve') };
    eve.awareness?.setLocalState(own);

    await holds(bob, adaId, own);
  });

  it('tells a connection whose state was refused because its client id belongs to another user', async () => {
    const ada = await join(ADA);
    ada.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await waitUntil(() => (handled.get(ADA) ?? 0) >= 2);
    const eve = await join(EVE, ROOM, ada.document.clientID);
    const told: unknown[] = [];
    eve.on('stateless', ({ payload }: { payload: string }) => { told.push(payload); });

    // A burst sent before the first refusal arrives: the client must move once, not once per update.
    for (let tick = 0; tick < 3; tick += 1) eve.awareness?.setLocalState({ user: userOf(EVE, `Eve ${tick}`) });
    const before = handled.get(EVE) ?? 0;
    eve.awareness?.setLocalState({ user: userOf(EVE, 'Eve') });
    await waitUntil(() => (handled.get(EVE) ?? 0) > before && told.length > 0);

    expect(told).toEqual([awarenessIdTakenMessage(ada.document.clientID)]);
  });

  it('shows a client that moves to new ids, emptying each one it leaves, once and for good', async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const awareness = ada.awareness;
    if (!awareness) throw new Error('The provider has no awareness');
    const shown = { user: userOf(ADA, 'Ada') };
    awareness.setLocalState(shown);
    await holds(bob, awareness.clientID, shown);

    // What the client does when Yjs gives its document a new id: empty the old id, then publish under
    // the new one, twice, as the first state of a new id carries a clock peers ignore.
    for (let move = 1; move <= 6; move += 1) {
      awareness.setLocalState({});
      awareness.clientID = 3000 + move;
      awareness.setLocalState({});
      awareness.setLocalState(shown);
      await holds(bob, awareness.clientID, shown);
    }

    const showing = [...(bob.awareness?.getStates().values() ?? [])].filter((state) => JSON.stringify(state).includes(ADA));
    expect(showing).toHaveLength(1);
  });

  it('binds no more than 32 client ids for one connection at once, emptied ones included', async () => {
    const bob = await join(BOB);
    const eve = await join(EVE);
    eve.awareness?.setLocalState({ user: userOf(EVE, 'Eve') });
    await holds(bob, eve.document.clientID, { user: userOf(EVE, 'Eve') });

    // Each id shown and emptied again, so the limit on ids shown at once never applies.
    for (let index = 0; index < 40; index += 1) {
      const awareness = forgedAwareness(4000 + index);
      awareness.setLocalState({ user: userOf(EVE, `Eve ${index}`) });
      send(eve, awareness);
      awareness.setLocalState({});
      send(eve, awareness);
    }
    const last = { user: userOf(EVE, 'Eve at last') };
    eve.awareness?.setLocalState(last);
    await holds(bob, eve.document.clientID, last);

    // Eve's own id is the first of the 32; an id refused is never relayed, not even emptied.
    const forgedIds = [...(bob.awareness?.getStates().keys() ?? [])].filter((clientId) => clientId >= 4000 && clientId < 4040);
    expect(forgedIds.toSorted((a, b) => a - b)).toEqual(Array.from({ length: 31 }, (_, index) => 4000 + index));
  });

  /** Shows an identity under `clientId` over `via`'s connection, and then takes it away. */
  function showBriefly(via: HocuspocusProvider, userId: string, clientId: number): void {
    const awareness = forgedAwareness(clientId);
    for (const state of [{ user: userOf(userId, 'Briefly') }, {}]) {
      awareness.setLocalState(state);
      send(via, awareness);
    }
  }

  it('shows a client whose ids are used up again as soon as its oldest id is old enough to be forgotten', async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const shown = { user: userOf(ADA, 'Ada') };
    ada.awareness?.setLocalState(shown);
    await holds(bob, ada.document.clientID, shown);
    for (let index = 0; index < 31; index += 1) showBriefly(ada, ADA, 7000 + index);
    const last = forgedAwareness(7100);
    last.setLocalState(shown);
    send(ada, last);
    const marker = { user: userOf(ADA, 'Ada, later') };
    ada.awareness?.setLocalState(marker);
    await holds(bob, ada.document.clientID, marker);
    expect(bob.awareness?.getStates().has(7100)).toBe(false);

    clock += ID_KEPT_MS;
    last.setLocalState(shown);
    send(ada, last);
    await holds(bob, 7100, shown);

    // The oldest id that Ada no longer shows is anybody's again, and the next one is still hers.
    const eve = await join(EVE);
    for (const clientId of [7001, 7000]) {
      const taker = forgedAwareness(clientId);
      for (let tick = 0; tick < 5; tick += 1) taker.setLocalState({ user: userOf(EVE, 'Eve') });
      send(eve, taker);
    }
    await holds(bob, 7000, { user: userOf(EVE, 'Eve') });
    expect(JSON.stringify(bob.awareness?.getStates().get(7001))).not.toContain(EVE);
  });

  it('does not forget an id that another connection of the same person shows by now', async () => {
    const bob = await join(BOB);
    const first = await join(ADA);
    showBriefly(first, ADA, 8000);
    const second = await join(ADA, ROOM, 8000);
    const shown = { user: userOf(ADA, 'Ada') };
    for (let tick = 0; tick < 5; tick += 1) second.awareness?.setLocalState(shown);
    await holds(bob, 8000, shown);

    for (let index = 1; index < 32; index += 1) showBriefly(first, ADA, 8000 + index);
    clock += ID_KEPT_MS;
    const next = forgedAwareness(8100);
    next.setLocalState(shown);
    send(first, next);
    await holds(bob, 8100, shown);

    const eve = await join(EVE, ROOM, 8000);
    const told: unknown[] = [];
    eve.on('stateless', ({ payload }: { payload: string }) => { told.push(payload); });
    eve.awareness?.setLocalState({ user: userOf(EVE, 'Eve') });
    await waitUntil(() => told.length > 0);
    expect(told).toEqual([awarenessIdTakenMessage(8000)]);
    expect(bob.awareness?.getStates().get(8000)).toEqual(shown);
  });

  it('takes the text a client brings along from somebody else who has left', async () => {
    const ada = await join(ADA);
    const bob = await join(BOB);
    ada.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await holds(bob, ada.document.clientID, { user: userOf(ADA, 'Ada') });
    ada.destroy();

    // Bob has it, and the server does not, as after a restart before it was saved.
    const written = new Y.Doc();
    written.clientID = ada.document.clientID;
    written.getText(COLLAB_TEXT_NAME).insert(0, 'typed by Ada');
    Y.applyUpdate(bob.document, Y.encodeStateAsUpdate(written));

    const textOnServer = () => server.hocuspocus.documents.get(ROOM)?.getText(COLLAB_TEXT_NAME).toString();
    await waitUntil(() => textOnServer() === 'typed by Ada');
  });

  it("takes a client's state away when the connection now publishing it closes, not an older one", async () => {
    const bob = await join(BOB);
    const old = await join(ADA);
    const adaId = old.document.clientID;
    old.awareness?.setLocalState({ user: userOf(ADA, 'Ada') });
    await holds(bob, adaId, { user: userOf(ADA, 'Ada') });

    // The same client over a new connection while the old one has not closed yet, as after a network
    // change: its states, with a clock ahead of the old connection's, now come from the new one.
    const now = await join(ADA, ROOM, adaId);
    for (let tick = 0; tick < 10; tick += 1) now.awareness?.setLocalState({ user: userOf(ADA, 'Ada'), cursor: null });
    const moved = { user: userOf(ADA, 'Ada'), cursor: { anchor: endOfText, head: endOfText } };
    now.awareness?.setLocalState(moved);
    await holds(bob, adaId, moved);

    const closed = server.hocuspocus.documents.get(ROOM)?.getConnectionsCount() ?? 0;
    old.destroy();
    await waitUntil(() => (server.hocuspocus.documents.get(ROOM)?.getConnectionsCount() ?? 0) < closed);
    await new Promise((resolve) => { setTimeout(resolve, 100); });
    expect(bob.awareness?.getStates().get(adaId)).toEqual(moved);

    now.destroy();
    await waitUntil(() => !bob.awareness?.getStates().has(adaId));
  });

  it('relays an emptied state, which takes a user off the screen while the connection stays open', async () => {
    const ada = await join(ADA);
    const bob = await join(BOB);
    const shown = { user: userOf(ADA, 'Ada'), cursor: { anchor: endOfText, head: endOfText } };
    ada.awareness?.setLocalState(shown);
    await holds(bob, ada.document.clientID, shown);

    // What a client sends when its editor closes but its session goes on.
    ada.awareness?.setLocalState({});

    await holds(bob, ada.document.clientID, {});
  });

  it.each([
    ['an editor', ADA, ROOM],
    ['a viewer', VIC, ROOM],
    ['a member of the presence room', ADA, PRESENCE],
  ])('takes %s who leaves off the screen of the others while the connection stays open', async (_case, userId, room) => {
    const leaving = await join(userId, room);
    const bob = await join(BOB, room);
    const clientId = leaving.document.clientID;
    leaving.awareness?.setLocalState({ user: userOf(userId, 'Ada') });
    await holds(bob, clientId, { user: userOf(userId, 'Ada') });

    // What the provider does when the page goes away.
    leaving.pageHide();

    await waitUntil(() => bob.awareness?.getStates().has(clientId) === false);
    expect(leaving.isSynced).toBe(true);

    // The page is shown again, from the browser's cache of pages.
    leaving.awareness?.setLocalState({ user: userOf(userId, 'Ada again') });
    await holds(bob, clientId, { user: userOf(userId, 'Ada again') });
  });

  it.each([
    ['another editor', EVE],
    ['a viewer', VIC],
    ['another tab of the same person', ADA],
  ])('keeps a client on the screen of the others when %s says that it is gone', async (_case, senderId) => {
    const ada = await join(ADA);
    const bob = await join(BOB);
    const adaId = ada.document.clientID;
    const shown = { user: userOf(ADA, 'Ada') };
    ada.awareness?.setLocalState(shown);
    const sender = await join(senderId);
    const own = { user: userOf(senderId, 'Sender') };
    sender.awareness?.setLocalState(own);
    await holds(bob, adaId, shown);
    await holds(sender, adaId, shown);
    let hasLeft = false;
    bob.awareness?.on('change', ({ removed }: { removed: number[] }) => { hasLeft ||= removed.includes(adaId); });

    // Every client does this by itself for a peer it has not heard of for thirty seconds.
    if (sender.awareness) removeAwarenessStates(sender.awareness, [adaId], 'timeout');
    const later = { user: userOf(senderId, 'Sender later') };
    sender.awareness?.setLocalState(later);
    await holds(bob, sender.document.clientID, later);

    expect(hasLeft).toBe(false);
    expect(server.hocuspocus.documents.get(ROOM)?.awareness.getStates().get(adaId)).toEqual(shown);
    // Whoever gave her up sees her again as soon as she says something.
    const again = { user: userOf(ADA, 'Ada still here') };
    ada.awareness?.setLocalState(again);
    await holds(sender, adaId, again);
  });

  it('keeps an assistant on the screen of the others when somebody says that it is gone, until its session ends', async () => {
    const [projectId, yjsStateId] = ROOM.split('/');
    const bob = await join(BOB);
    const eve = await join(EVE);
    await assistants.publish({
      sessionId: 's1',
      projectId: ProjectId.create(projectId),
      grantId: AgentGrantId.create('550e8400-e29b-41d4-a716-446655440053'),
      files: [{ yjsStateId: YjsStateId.create(yjsStateId), fileNodeId: FileNodeId.create(NODE) }],
      agentName: 'Claude',
      onBehalfOf: 'Ada',
      activity: 'EDITING',
      claims: [],
      cursor: null,
      lastRequestAt: new Date(0),
    });
    await waitUntil(() => assistantIn(bob) !== undefined && assistantIn(eve) !== undefined);
    const assistantId = assistantIn(eve);

    if (eve.awareness && assistantId !== undefined) removeAwarenessStates(eve.awareness, [assistantId], 'timeout');
    const own = { user: userOf(EVE, 'Eve') };
    eve.awareness?.setLocalState(own);
    await holds(bob, eve.document.clientID, own);

    expect(assistantIn(bob)).toBe(assistantId);
    await assistants.clear('s1');
    await waitUntil(() => assistantIn(bob) === undefined);
  });

  it('refuses a message that is too big before it looks into it', async () => {
    const eve = await join(EVE);
    const connection = server.hocuspocus.documents.get(ROOM)?.getConnections()[0];
    const closed: unknown[] = [];
    connection?.onClose((_document, event) => { closed.push(event); });

    // An awareness message for the room whose content nobody can decode.
    const message = new Uint8Array(1024 * 1024 + 1).fill(255);
    message.set([ROOM.length, ...new TextEncoder().encode(ROOM), 1]);
    eve.configuration.websocketProvider.send(message);

    await waitUntil(() => closed.length > 0);
    expect(closed).toEqual([{ code: 1009, reason: 'Message Too Big' }]);
  });

  it('takes a client away from the id it leaves before its former connection has closed', async () => {
    const bob = await join(BOB);
    const former = await join(ADA);
    const previous = former.document.clientID;
    const shown = { user: userOf(ADA, 'Ada') };
    former.awareness?.setLocalState(shown);
    await holds(bob, previous, shown);

    // The same client over a new connection, given another id before it has renewed its state there.
    const { awareness } = await join(ADA, ROOM, previous);
    if (!awareness) throw new Error('The provider has no awareness');
    for (let tick = 0; tick < 5; tick += 1) awareness.setLocalState({});
    awareness.clientID = 6001;
    awareness.setLocalState({});
    awareness.setLocalState(shown);
    removeAwarenessStates(awareness, [previous], 'moved');
    await holds(bob, 6001, shown);

    await waitUntil(() => bob.awareness?.getStates().has(previous) === false);
    // The id it left has given its place back: three more fit beside the one it shows.
    for (const clientId of [6002, 6003, 6004]) {
      const more = forgedAwareness(clientId);
      more.setLocalState(shown);
      if (awareness) applyAwarenessUpdate(awareness, encodeAwarenessUpdate(more, [clientId]), 'forged');
      await holds(bob, clientId, shown);
    }
  });

  it('shows nobody whose connection closed before its last state was handled', async () => {
    const bob = await join(BOB);
    const ada = await join(ADA);
    const awareness = forgedAwareness(ada.document.clientID);
    awareness.setLocalState({ user: userOf(ADA, 'Ada') });
    const document = server.hocuspocus.documents.get(ROOM);
    const connection = document?.getConnections().find(({ context }) => context.userId === ADA);
    if (!connection) throw new Error('Ada is not connected');
    const before = handled.get(ADA) ?? 0;

    connection.handleMessage(new OutgoingMessage(ROOM).createAwarenessUpdateMessage(awareness).toUint8Array());
    connection.close();
    await waitUntil(() => (handled.get(ADA) ?? 0) > before);
    const own = { user: userOf(BOB, 'Bob') };
    bob.awareness?.setLocalState(own);
    await waitUntil(() => document?.awareness.getStates().has(bob.document.clientID) === true);

    expect([...(document?.awareness.getStates().keys() ?? [])]).toEqual([bob.document.clientID]);
  });

  it('checks a read-only presence connection the same way', async () => {
    const bob = await join(BOB, PRESENCE);
    const eve = await join(EVE, PRESENCE);
    const spoof = { user: userOf(ADA, 'Ada'), openFileNodeId: NODE };
    const seen = received(bob, eve.document.clientID);

    eve.awareness?.setLocalState(spoof);
    const own = { user: userOf(EVE, 'Eve'), openFileNodeId: NODE, cursorLine: 3 };
    eve.awareness?.setLocalState(own);

    await holds(bob, eve.document.clientID, own);
    expect(seen).not.toContainEqual(spoof);
  });
});
