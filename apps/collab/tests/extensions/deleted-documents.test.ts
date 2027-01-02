import { Connection } from '@hocuspocus/server';
import { DeletedDocumentsExtension } from '../../src/extensions/deleted-documents';
import { COLLAB_FILE_DELETED, COLLAB_PROJECT_DELETED, presenceRoomName } from '@asciidocollab/shared';
import { openProject } from '../helpers/open-project';
import { waitUntil } from '../helpers/wait-until';

const OTHER_PROJECT = '880e8400-e29b-41d4-a716-446655440003';

/** Does what the API asks for after a deletion, and answers how many connections it ended. */
async function closeDeleted(project: Awaited<ReturnType<typeof openProject>>, projectId = project.projectId.value): Promise<number> {
  return project.documentRooms.end(await project.documentRooms.findDeleted(projectId));
}

/** Ana has the document open; it goes, and Ben joins. `pause` ends once the test says so. */
async function joinMeanwhile(remove: (project: Awaited<ReturnType<typeof openProject>>) => Promise<void>) {
  const pause = Promise.withResolvers<void>();
  const looked = Promise.withResolvers<void>();
  const project = await openProject([], () => {
    looked.resolve();
    return pause.promise;
  });
  const ana = project.join(project.roomName);
  await waitUntil(() => ana.provider.synced);
  await remove(project);
  const ben = project.join(project.roomName);
  await looked.promise;
  return { project, ana, ben, endPause: () => { pause.resolve(); } };
}

describe('closing the rooms of deleted documents', () => {
  it('ends every session of the document, says why, and keeps the project open', async () => {
    const project = await openProject();
    try {
      const [ana, ben] = [project.join(project.roomName), project.join(project.roomName)];
      const inPresence = project.join(presenceRoomName(project.projectId.value));
      await waitUntil(() => ana.provider.synced && ben.provider.synced && inPresence.provider.synced);
      await project.deleteDocument();

      expect(await closeDeleted(project)).toBe(2);

      await waitUntil(() => ana.ends.length > 0 && ben.ends.length > 0);
      expect([ana.ends, ben.ends]).toEqual([[COLLAB_FILE_DELETED], [COLLAB_FILE_DELETED]]);
      expect(inPresence.ends).toEqual([]);
      await waitUntil(() => !project.server.hocuspocus.documents.has(project.roomName));
    } finally {
      await project.close();
    }
  });

  it('saves nothing of what was typed last', async () => {
    const project = await openProject();
    try {
      const { provider } = project.join(project.roomName);
      await waitUntil(() => provider.synced);
      await project.deleteDocument();
      provider.document.getText('codemirror').insert(0, 'typed at the last moment');
      await waitUntil(() => project.server.hocuspocus.documents.get(project.roomName)?.getText('codemirror').length !== 0);

      await closeDeleted(project);

      await waitUntil(() => !project.server.hocuspocus.documents.has(project.roomName));
      expect(await project.fileText('/intro.adoc')).toBeNull();
      expect(await project.persistedText()).toBeNull();
    } finally {
      await project.close();
    }
  });

  it('ends nothing while the document is there, and looks at no other project', async () => {
    const project = await openProject();
    try {
      const inDocument = project.join(project.roomName);
      await waitUntil(() => inDocument.provider.synced);
      expect(await closeDeleted(project)).toBe(0);

      await project.deleteDocument();
      expect(await closeDeleted(project, OTHER_PROJECT)).toBe(0);

      expect(inDocument.ends).toEqual([]);
      expect(await project.documentRooms.findDeleted()).toEqual([project.roomName]);
    } finally {
      await project.close();
    }
  });

  it('ends nothing when the database does not answer, and logs that', async () => {
    const project = await openProject();
    try {
      const inDocument = project.join(project.roomName);
      await waitUntil(() => inDocument.provider.synced);
      project.failLookups(new Error('the database is away'));

      expect(await closeDeleted(project)).toBe(0);

      expect(inDocument.ends).toEqual([]);
      expect(project.logged).toEqual([[{ err: new Error('the database is away'), name: project.roomName }, expect.any(String)]]);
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
      await project.deleteDocument();
      expect(await closeDeleted(project)).toBe(0);
      loading.resolve();

      await waitUntil(() => late.ends.length > 0);
      expect(late.ends).toEqual([COLLAB_FILE_DELETED]);
    } finally {
      await project.close();
    }
  });

  describe('when somebody joins while the document is not there', () => {
    it('ends nobody when it is back after a pause, as the demo project is when it is built again', async () => {
      const { project, ana, ben, endPause } = await joinMeanwhile((opened) => opened.deleteProject());
      try {
        await project.rebuildProject('= Demo\n');
        const again = jest.spyOn(project.documentRepository, 'findByYjsStateId');
        endPause();
        await waitUntil(() => again.mock.calls.length > 0);
        await waitUntil(() => ben.provider.synced);
        expect([ana.ends, ben.ends]).toEqual([[], []]);
      } finally {
        await project.close();
      }
    });

    it.each([
      ['file', COLLAB_FILE_DELETED, (opened: Awaited<ReturnType<typeof openProject>>) => opened.deleteDocument()],
      ['project', COLLAB_PROJECT_DELETED, (opened: Awaited<ReturnType<typeof openProject>>) => opened.deleteProject()],
    ])('ends only the session of who joined when it is still gone, and says that the %s was deleted', async (_what, reason, remove) => {
      const { project, ana, ben, endPause } = await joinMeanwhile(remove);
      try {
        expect(ben.ends).toEqual([]);
        endPause();
        await waitUntil(() => ben.ends.length > 0);
        expect([ana.ends, ben.ends]).toEqual([[], [reason]]);
      } finally {
        await project.close();
      }
    });
  });

  it('says that the project is gone when it turns out to be, also to those without a file open', async () => {
    const project = await openProject();
    try {
      const inDocument = project.join(project.roomName);
      const inPresence = project.join(presenceRoomName(project.projectId.value));
      await waitUntil(() => inDocument.provider.synced && inPresence.provider.synced);
      await project.deleteProject();

      expect(await closeDeleted(project)).toBe(2);

      await waitUntil(() => inDocument.ends.length > 0 && inPresence.ends.length > 0);
      expect([inDocument.ends, inPresence.ends]).toEqual([[COLLAB_PROJECT_DELETED], [COLLAB_PROJECT_DELETED]]);
    } finally {
      await project.close();
    }
  });

  it('has nobody to disconnect from a room that is not open or is no document', async () => {
    const project = await openProject();
    try {
      expect(await project.documentRooms.end([project.roomName, presenceRoomName(project.projectId.value), 'nonsense'])).toBe(0);
    } finally {
      await project.close();
    }
  });

  it('leaves time for a project to be built again before it ends a session', async () => {
    const project = await openProject();
    jest.useFakeTimers();
    try {
      const close = jest.fn();
      const rooms = new DeletedDocumentsExtension({
        hocuspocus: () => ({ documents: new Map() }),
        documentRepo: { findByYjsStateId: async () => null },
        fileNodeRepo: { findByProjectId: async () => [] },
        projectRooms: project.rooms,
        logger: { error: jest.fn() },
      });
      await rooms.connected({ documentName: project.roomName, connection: Object.assign(Object.create(Connection.prototype), { close }) });
      await jest.advanceTimersByTimeAsync(5000);
      expect(close).not.toHaveBeenCalled();
      await jest.advanceTimersByTimeAsync(5000);
      expect(close).toHaveBeenCalledWith(expect.objectContaining({ reason: COLLAB_PROJECT_DELETED }));
    } finally {
      jest.useRealTimers();
      await project.close();
    }
  });
});
