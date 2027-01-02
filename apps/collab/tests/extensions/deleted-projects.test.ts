import { AgentGrantId, FileNodeId, ProjectId } from '@asciidocollab/domain';
import { COLLAB_PROJECT_DELETED, presenceRoomName } from '@asciidocollab/shared';
import { openProject } from '../helpers/open-project';
import { waitUntil } from '../helpers/wait-until';

const OTHER_PROJECT = '880e8400-e29b-41d4-a716-446655440003';

describe('closing the rooms of a deleted project', () => {
  it('ends every session of its documents and its presence, and says why', async () => {
    const project = await openProject();
    try {
      const inDocument = project.join(project.roomName);
      const inPresence = project.join(presenceRoomName(project.projectId.value));
      await waitUntil(() => inDocument.provider.synced && inPresence.provider.synced);
      await project.deleteProject();

      expect(await project.rooms.closeProject(project.projectId.value)).toBe(2);

      await waitUntil(() => inDocument.ends.length > 0 && inPresence.ends.length > 0);
      expect(inDocument.ends).toEqual([COLLAB_PROJECT_DELETED]);
      expect(inPresence.ends).toEqual([COLLAB_PROJECT_DELETED]);
      await waitUntil(() => project.server.hocuspocus.documents.size === 0);
    } finally {
      await project.close();
    }
  });

  it('lets people back in once the project is rebuilt under the same id', async () => {
    const project = await openProject();
    try {
      await project.deleteProject();
      await project.rooms.closeProject(project.projectId.value);
      await project.rebuildProject('the new text');

      const inDocument = project.join(project.roomName);
      const inPresence = project.join(presenceRoomName(project.projectId.value));
      await waitUntil(() => inDocument.provider.synced && inPresence.provider.synced);
      await new Promise((resolve) => setTimeout(resolve, 100));

      expect(inDocument.ends).toEqual([]);
      expect(inPresence.ends).toEqual([]);
      expect(inDocument.provider.document.getText('codemirror').toString()).toBe('the new text');
    } finally {
      await project.close();
    }
  });

  it('ends a late session also when the database does not say whether the project is back', async () => {
    const project = await openProject();
    try {
      await project.deleteProject();
      await project.rooms.closeProject(project.projectId.value);
      project.failLookups(new Error('the database is away'));

      const late = project.join(presenceRoomName(project.projectId.value));

      await waitUntil(() => late.ends.length > 0);
      expect(late.ends).toEqual([COLLAB_PROJECT_DELETED]);
    } finally {
      await project.close();
    }
  });

  it('drops what was typed last instead of saving it', async () => {
    const project = await openProject();
    try {
      const { provider } = project.join(project.roomName);
      await waitUntil(() => provider.synced);
      provider.document.getText('codemirror').insert(0, 'typed at the last moment');
      await waitUntil(() => project.server.hocuspocus.documents.get(project.roomName)?.getText('codemirror').length !== 0);
      await project.deleteProject();

      await project.rooms.closeProject(project.projectId.value);

      await waitUntil(() => project.server.hocuspocus.documents.size === 0);
      expect(await project.fileText('/intro.adoc')).toBeNull();
      expect(await project.persistedText()).toBeNull();
    } finally {
      await project.close();
    }
  });

  it('leaves other projects alone', async () => {
    const project = await openProject();
    try {
      const elsewhere = project.join(presenceRoomName(OTHER_PROJECT));
      await waitUntil(() => elsewhere.provider.synced);

      expect(await project.rooms.closeProject(project.projectId.value)).toBe(0);

      const later = project.join(presenceRoomName(OTHER_PROJECT));
      await waitUntil(() => later.provider.synced);
      expect(elsewhere.ends).toEqual([]);
      expect(later.ends).toEqual([]);
    } finally {
      await project.close();
    }
  });

  it('ends the session of a person whose room was still loading', async () => {
    const loading = Promise.withResolvers<void>();
    const reached = Promise.withResolvers<void>();
    const project = await openProject([{
      onLoadDocument: async () => {
        reached.resolve();
        await loading.promise;
      },
    }]);
    try {
      const late = project.join(project.roomName);
      await reached.promise;
      await project.deleteProject();
      expect(await project.rooms.closeProject(project.projectId.value)).toBe(0);
      loading.resolve();

      await waitUntil(() => late.ends.length > 0);
      expect(late.ends).toEqual([COLLAB_PROJECT_DELETED]);
    } finally {
      await project.close();
    }
  });

  it('takes the agents at work in the project out of sight, and no others', async () => {
    const project = await openProject();
    try {
      const entry = {
        grantId: AgentGrantId.create('550e8400-e29b-41d4-a716-446655440061'),
        agentName: 'Assistant',
        onBehalfOf: 'Ana',
        activity: 'READING' as const,
        files: [{ fileNodeId: FileNodeId.create('22222222-e29b-41d4-a716-446655440222'), yjsStateId: project.yjsStateId }],
        claims: [],
        cursor: null,
        lastRequestAt: new Date(),
      };
      await project.agents.publish({ ...entry, sessionId: 'here', projectId: project.projectId });
      await project.agents.publish({ ...entry, sessionId: 'elsewhere', projectId: ProjectId.create(OTHER_PROJECT) });

      await project.rooms.closeProject(project.projectId.value);

      const shown = await project.agents.entries();
      expect(shown.map(({ sessionId }) => sessionId)).toEqual(['elsewhere']);
    } finally {
      await project.close();
    }
  });
});
