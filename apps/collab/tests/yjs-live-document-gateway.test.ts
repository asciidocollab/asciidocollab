import { fileStays } from './helpers/file-stays';
import { waitUntil } from './helpers/wait-until';
import { Server, type Extension } from '@hocuspocus/server';
import * as Y from 'yjs';
import { AgentGrantId, CollaborativeDocumentUnavailableError, FileNodeId, FilePath, ProjectId, UserId, YjsStateId } from '@asciidocollab/domain';
import type { LiveDocumentKey } from '@asciidocollab/domain';
import { packRelativePositionPair } from '@asciidocollab/shared';
import { describeLiveDocumentGatewayContract } from '../../../packages/domain/tests/ports/live/live-document-gateway.contract';
import { liveContractFixtures } from '../../../packages/domain/tests/ports/live/live-contract-fixtures';
import { destroyFailedLoads } from '../src/failed-loads';
import { offsetOfPosition } from '../src/anchor-positions';
import { LIVE_ATTRIBUTION_CONTEXT_KEY, YjsLiveDocumentGateway, roomNameOf } from '../src/yjs-live-document-gateway';

/** A collab server whose saved states live in a map, with the gateway over it. */
function gatewayWorld(fileNodes = fileStays(), logger = { error: jest.fn() }) {
  const states = new Map<string, Uint8Array>();
  const loads: string[] = [];
  const origins: unknown[] = [];
  const extension: Extension = {
    async onLoadDocument({ documentName, document }) {
      loads.push(documentName);
      const state = states.get(documentName);
      if (state !== undefined) Y.applyUpdate(document, state);
      document.on('afterTransaction', (transaction: Y.Transaction) => {
        if (transaction.changed.size > 0) origins.push(transaction.origin);
      });
    },
    async onStoreDocument({ documentName, document }) {
      states.set(documentName, Y.encodeStateAsUpdate(document));
    },
  };
  const server = new Server({ port: 0, debounce: 5, extensions: [extension] });
  destroyFailedLoads(server.hocuspocus);
  const yjsStateStore = {
    load: async (projectId: ProjectId, yjsStateId: YjsStateId) => {
      const state = states.get(`${projectId.value}/${yjsStateId.value}`);
      return state === undefined ? null : Buffer.from(state);
    },
  };
  const gateway = new YjsLiveDocumentGateway(server.hocuspocus, yjsStateStore, fileNodes, undefined, logger);
  return {
    server,
    gateway,
    states,
    loads,
    origins,
    seed(document: LiveDocumentKey, text: string) {
      const saved = new Y.Doc();
      saved.getText('codemirror').insert(0, text);
      states.set(roomNameOf(document), Y.encodeStateAsUpdate(saved));
      saved.destroy();
    },
  };
}

describeLiveDocumentGatewayContract(liveContractFixtures({ ProjectId, YjsStateId, UserId, AgentGrantId, FileNodeId }), async () => {
  const world = gatewayWorld();
  return {
    gateway: world.gateway,
    seed: async (document, text) => world.seed(document, text),
    close: () => world.server.destroy(),
  };
});

describe('YjsLiveDocumentGateway', () => {
  const document: LiveDocumentKey = {
    projectId: ProjectId.create('770e8400-e29b-41d4-a716-446655440003'),
    yjsStateId: YjsStateId.create('11111111-e29b-41d4-a716-446655440111'),
  };
  const attribution = { userId: UserId.create('550e8400-e29b-41d4-a716-446655440001'), grantId: null, agentName: null };

  it('reads a dormant room from its saved state without loading it', async () => {
    const world = gatewayWorld();
    try {
      world.seed(document, 'saved text');
      expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('saved text');
      expect(world.loads).toEqual([]);
      expect(await world.gateway.isLoaded(document)).toBe(false);
    } finally {
      await world.server.destroy();
    }
  });

  it('loads a room that was never saved to read it', async () => {
    const world = gatewayWorld();
    try {
      expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('');
      expect(world.loads).toEqual([roomNameOf(document)]);
    } finally {
      await world.server.destroy();
    }
  });

  it('is unavailable for a change of a room that can not be loaded', async () => {
    const world = gatewayWorld();
    try {
      world.states.set(roomNameOf(document), new Uint8Array([255]));
      await expect(world.gateway.transact(document, attribution, () => 'done')).rejects.toThrow(CollaborativeDocumentUnavailableError);
    } finally {
      await world.server.destroy();
    }
  });

  it('reads a loaded room from the live document', async () => {
    const world = gatewayWorld();
    const editor = await world.server.hocuspocus.openDirectConnection(roomNameOf(document));
    try {
      await editor.transact((live) => live.getText('codemirror').insert(0, 'typed, not saved'));
      expect(await world.gateway.isLoaded(document)).toBe(true);
      expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('typed, not saved');
    } finally {
      await editor.disconnect();
      await world.server.destroy();
    }
  });

  it('lands a write as one transaction carrying the attribution, and saves the room', async () => {
    const world = gatewayWorld();
    try {
      world.seed(document, 'a b c');
      await world.gateway.transact(document, attribution, (live) => {
        live.replace({ from: 4, to: 5 }, 'C');
        live.replace({ from: 0, to: 1 }, 'A');
      });
      expect(world.origins).toHaveLength(1);
      expect(world.origins[0]).toMatchObject({ source: 'local', context: { [LIVE_ATTRIBUTION_CONTEXT_KEY]: attribution } });
      const saved = new Y.Doc();
      Y.applyUpdate(saved, world.states.get(roomNameOf(document)) ?? new Uint8Array());
      expect(saved.getText('codemirror').toString()).toBe('A b C');
    } finally {
      await world.server.destroy();
    }
  });

  describe('a change for a file at one path', () => {
    const file = { id: FileNodeId.create('22222222-e29b-41d4-a716-446655440222'), path: FilePath.create('/guide.adoc') };
    const shout = (world: ReturnType<typeof gatewayWorld>) =>
      world.gateway.transactAt(document, attribution, file, new Date(Date.now() + 5000), (live) => {
        live.replace({ from: 0, to: 4 }, 'TEXT');
        return 'done';
      });

    it('lands while the file is held there, in a room that is loaded before', async () => {
      const steps: string[] = [];
      const { whileInPlace } = fileStays(file.path.value);
      const world = gatewayWorld({
        whileInPlace: async (...held) => {
          steps.push(`held with ${world.loads.length} room loaded and ${world.origins.length} changes made`);
          const result = await whileInPlace(...held);
          steps.push(`let go with ${world.origins.length} change made`);
          return result;
        },
      });
      try {
        world.seed(document, 'text');
        expect(await shout(world)).toEqual({ value: 'done' });
        expect(steps).toEqual(['held with 1 room loaded and 0 changes made', 'let go with 1 change made']);
        expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('TEXT');
      } finally {
        await world.server.destroy();
      }
    });

    it.each([['elsewhere', '/drafts/guide.adoc'], ['gone', null]])('is not made when the file is %s, and the room closes', async (_where, at) => {
      const world = gatewayWorld(fileStays(at));
      try {
        world.seed(document, 'text');
        expect(await shout(world)).toBeNull();
        await waitUntil(async () => !(await world.gateway.isLoaded(document)));
        expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('text');
      } finally {
        await world.server.destroy();
      }
    });

    it('is answered as it is when leaving the room fails, which is logged', async () => {
      const failure = new Error('the session row could not be looked up');
      const logger = { error: jest.fn() };
      const world = gatewayWorld(fileStays(null), logger);
      world.server.hocuspocus.configuration.extensions.push({ onDisconnect: async () => { throw failure; } });
      try {
        world.seed(document, 'text');
        expect(await shout(world)).toBeNull();
        await waitUntil(async () => logger.error.mock.calls.length > 0);
        expect(logger.error).toHaveBeenCalledWith({ err: failure }, expect.stringContaining('failed'));
      } finally {
        await world.server.destroy();
      }
    });

    it('is unavailable, not unknown, when the file can not be held, and waits for it no longer than until the deadline', async () => {
      const held = new Error('held by another transaction');
      const waits: (number | undefined)[] = [];
      const world = gatewayWorld({
        whileInPlace: async (_id, _work, waitMs) => {
          waits.push(waitMs);
          throw held;
        },
      });
      try {
        world.seed(document, 'text');
        const refused = await shout(world).catch((error: unknown) => error);
        expect(refused).toBeInstanceOf(CollaborativeDocumentUnavailableError);
        expect(refused).toHaveProperty('cause', held);
        await world.gateway.transactAt(document, attribution, file, new Date(0), () => 'late').catch(() => undefined);
        expect(waits).toEqual([expect.any(Number), 0]);
        expect(waits[0]).toBeGreaterThan(0);
        expect(waits[0]).toBeLessThanOrEqual(5000);
        expect(await world.gateway.transact(document, null, (live) => live.text())).toBe('text');
      } finally {
        await world.server.destroy();
      }
    });

    it('fails with what went wrong once it was made, as nobody knows then what became of it', async () => {
      const lost = new Error('connection lost');
      const { whileInPlace } = fileStays(file.path.value);
      const world = gatewayWorld({
        whileInPlace: async (...held) => {
          await whileInPlace(...held);
          throw lost;
        },
      });
      try {
        world.seed(document, 'text');
        await expect(shout(world)).rejects.toBe(lost);
      } finally {
        await world.server.destroy();
      }
    });
  });

  it('resolves no position that names another part of the document, and adds nothing to it', async () => {
    const world = gatewayWorld();
    const editor = await world.server.hocuspocus.openDirectConnection(roomNameOf(document));
    try {
      await editor.transact((live) => live.getText('codemirror').insert(0, 'text'));
      const live = world.server.hocuspocus.documents.get(roomNameOf(document));
      if (live === undefined) throw new Error('not loaded');
      const names = [...live.share.keys()];
      const crafted = Array.from({ length: 20 }, (_, index) => {
        const position = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(new Y.Doc().getText(`made-up-${index}`), 0));
        return packRelativePositionPair(position, position);
      });
      expect(await world.gateway.transact(document, null, (text) => crafted.map((anchor) => text.resolve(anchor)))).toEqual(crafted.map(() => null));
      expect([...live.share.keys()]).toEqual(names);
      expect(await world.gateway.transact(document, null, (text) => text.resolve(text.anchorFor({ from: 0, to: 4 })))).toEqual({ from: 0, to: 4 });
    } finally {
      await editor.disconnect();
      await world.server.destroy();
    }
  });

  it('resolves no position that names nothing at all, and never throws over one', async () => {
    const world = gatewayWorld();
    try {
      world.seed(document, 'text');
      // An unknown position kind decodes into one with neither a character, a part nor a name.
      const nowhere = new Uint8Array([9]);
      const inText = Y.encodeRelativePosition(Y.createRelativePositionFromTypeIndex(new Y.Doc().getText('codemirror'), 0));
      const crafted = [packRelativePositionPair(nowhere, nowhere), packRelativePositionPair(inText, nowhere), packRelativePositionPair(nowhere, inText)];
      expect(await world.gateway.transact(document, null, (text) => crafted.map((anchor) => text.resolve(anchor)))).toEqual([null, null, null]);
    } finally {
      await world.server.destroy();
    }
  });

  it('shows no cursor for a browser whose position names nothing at all', () => {
    const live = new Y.Doc();
    expect(offsetOfPosition(new Y.RelativePosition(null, null, null), live)).toBeNull();
    expect(offsetOfPosition(Y.createRelativePositionFromJSON({ item: { client: 'who', clock: {} } }), live)).toBeNull();
  });

  it('passes on what the write throws', async () => {
    const world = gatewayWorld();
    try {
      await expect(
        world.gateway.transact(document, attribution, () => {
          throw new Error('refused');
        }),
      ).rejects.toThrow('refused');
    } finally {
      await world.server.destroy();
    }
  });
});
