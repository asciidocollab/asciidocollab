import { HocuspocusProvider } from '@hocuspocus/provider';
import type { Extension, Hocuspocus } from '@hocuspocus/server';
import * as Y from 'yjs';
import type { FileNodeRepository } from '@asciidocollab/domain';
import { AgentPresenceExtension, AwarenessAgentPresencePublisher } from '../../src/agent-presence';
import { DeletedDocumentsExtension } from '../../src/extensions/deleted-documents';
import { DeletedProjectsExtension } from '../../src/extensions/deleted-projects';
import { persistedDocumentFixture } from './persisted-document';

/**
 * A running server with the project's document, and people who open its rooms.
 *
 * @param alsoRuns - Another extension of the server.
 * @param pause - What passes between two looks at a document that is not there when somebody joins it.
 */
export async function openProject(alsoRuns: Extension = {}, pause: () => Promise<void> = async () => {}) {
  let live: Pick<Hocuspocus, 'documents'> = { documents: new Map() };
  const agents = new AwarenessAgentPresencePublisher(() => live);
  const fileNodeRepo: Pick<FileNodeRepository, 'findByProjectId'> = {
    findByProjectId: async (projectId) => fixture.fileNodeRepository.findByProjectId(projectId),
  };
  const rooms = new DeletedProjectsExtension(() => live, agents, fileNodeRepo);
  const logged: unknown[] = [];
  const documentRooms = new DeletedDocumentsExtension({
    hocuspocus: () => live,
    documentRepo: { findByYjsStateId: async (id) => fixture.documentRepository.findByYjsStateId(id) },
    fileNodeRepo,
    projectRooms: rooms,
    pause,
    logger: { error: (...entry: unknown[]) => { logged.push(entry); } },
  });
  const fixture = await persistedDocumentFixture(undefined, undefined, [alsoRuns, new AgentPresenceExtension(agents), rooms, documentRooms]);
  live = fixture.server.hocuspocus;
  fixture.server.configuration.quiet = true;
  fixture.server.configuration.stopOnSignals = false;
  await fixture.server.listen();
  const people: HocuspocusProvider[] = [];
  return {
    ...fixture,
    rooms,
    documentRooms,
    agents,
    /** What the lookups of deleted documents logged. */
    logged,
    /** Joins a room, recording why the server ends the session, if it does. */
    join(name: string) {
      const ends: string[] = [];
      const provider = new HocuspocusProvider({
        url: `ws://127.0.0.1:${fixture.server.address.port}`,
        name,
        token: 'anyone',
        document: new Y.Doc(),
        onClose: ({ event }) => { ends.push(event.reason); },
      });
      people.push(provider);
      return { provider, ends };
    },
    async close() {
      for (const provider of people) provider.destroy();
      await agents.close();
      await fixture.cleanup();
    },
  };
}
