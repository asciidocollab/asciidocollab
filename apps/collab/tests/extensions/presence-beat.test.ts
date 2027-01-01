import pino from 'pino';
import * as Y from 'yjs';
import { jest } from '@jest/globals';
import { HocuspocusProvider } from '@hocuspocus/provider';
import type { Server } from '@hocuspocus/server';
import { AWARENESS_STILL_THERE, colorForUser, presenceRoomName } from '@asciidocollab/shared';
import { createCollabServer } from '../../src/server.js';
import { waitUntil } from '../helpers/wait-until.js';

const ROOM = '550e8400-e29b-41d4-a716-446655440001/550e8400-e29b-41d4-a716-446655440002';
const PRESENCE = presenceRoomName('550e8400-e29b-41d4-a716-446655440001');
const ADA = '550e8400-e29b-41d4-a716-446655440003';
const BOB = '550e8400-e29b-41d4-a716-446655440004';

// Part of every server that createCollabServer makes, so the tests pass no extension for it.
describe('asking clients whether they are still there', () => {
  let server: Server;
  const providers: HocuspocusProvider[] = [];

  beforeEach(async () => {
    const signIn = {
      async onAuthenticate({ token, context }: { token: string; context: { userId?: string } }) { context.userId = token; },
    };
    const settings = { get: async () => '30', set: async () => {} };
    server = await createCollabServer({ port: 0, logger: pino({ level: 'silent' }), presenceBeatMs: 20 }, [signIn], settings);
    server.configuration.quiet = true;
    server.configuration.stopOnSignals = false;
    await server.listen();
  });

  afterEach(async () => {
    for (const provider of providers.splice(0)) provider.destroy();
    await server.destroy();
  });

  /** Opens a room, and counts how often the client is asked. */
  async function join(userId: string, room: string): Promise<{ client: HocuspocusProvider; asked: () => number }> {
    let asked = 0;
    const client = new HocuspocusProvider({
      url: `ws://127.0.0.1:${server.address.port}`,
      name: room,
      document: new Y.Doc(),
      token: userId,
      onStateless: ({ payload }) => { if (payload === AWARENESS_STILL_THERE) asked += 1; },
    });
    providers.push(client);
    await waitUntil(() => client.isSynced);
    return { client, asked: () => asked };
  }

  it('asks everybody in every room again and again', async () => {
    const ada = await join(ADA, ROOM);
    const bob = await join(BOB, PRESENCE);
    await waitUntil(() => ada.asked() > 2 && bob.asked() > 2);
  });

  it('leaves the server with no room, and stops with the server', async () => {
    const stopped = jest.spyOn(globalThis, 'clearInterval');
    const ada = await join(ADA, ROOM);
    ada.client.destroy();
    await waitUntil(() => server.hocuspocus.documents.size === 0);
    stopped.mockClear();

    await server.destroy();

    expect(stopped).toHaveBeenCalledTimes(1);
    stopped.mockRestore();
  });

  it('keeps a client on the screen of the others that renews its state only when it is asked', async () => {
    const ada = await join(ADA, ROOM);
    const bob = await join(BOB, ROOM);
    const { awareness } = ada.client;
    if (!awareness) throw new Error('The provider has no awareness');
    awareness.setLocalState({ user: { userId: ADA, name: 'Ada', ...colorForUser(ADA), avatarKey: null } });
    await waitUntil(() => bob.client.awareness?.getStates().has(awareness.clientID) === true);
    const renewals: number[] = [];
    bob.client.awareness?.on('update', ({ updated }: { updated: number[] }) => { renewals.push(...updated); });

    ada.client.on('stateless', () => awareness.setLocalState(awareness.getLocalState()));

    await waitUntil(() => renewals.filter((clientId) => clientId === awareness.clientID).length > 2);
  });
});
