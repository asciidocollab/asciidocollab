import Fastify from 'fastify';
import { DELETED_FILES_INTERVAL_MS, DELETED_PROJECTS_INTERVAL_MS, deletedFilesCleanUp, settleDeletedFiles } from '../../src/plugins/deleted-files-clean-up';
import { decorateApp } from '../helpers/decorate-app';

/** An app with one node's files set aside; `at` is where the node is, null for a deleted one. `projects` are those set aside. */
function appWithFilesSetAside(at: string | null, listSetAside?: jest.Mock, projects: readonly unknown[] = []) {
  const app = Fastify();
  const files = { projectId: { value: 'p' }, fileNodeId: { value: 'n' }, putBack: jest.fn(async () => {}), discard: jest.fn(async () => {}) };
  decorateApp(app, 'repos', {
    project: {
      findById: jest.fn(async () => ({})),
      whileThere: jest.fn(async ({ value }: { value: string }, work: () => Promise<unknown>) => (value === 'there' ? { value: await work() } : null)),
    },
    auditLog: { findWithFilters: jest.fn(async ({ resourceId }: { resourceId: string }) => ({
      items: [], total: resourceId === 'deleted' ? 1 : 0, page: 1, limit: 1,
    })) },
    fileNode: { whileInPlace: jest.fn(async (_id: unknown, work: (path: unknown) => Promise<unknown>) => (at === null ? null : { value: await work({ value: at }) })) },
  });
  decorateApp(app, 'stores', {
    fileStore: { listProjectsSetAside: jest.fn(async () => projects), listSetAside: listSetAside ?? jest.fn(async () => [files]) },
  });
  return { app, files };
}

const pass = (ms: number) => jest.advanceTimersByTimeAsync(ms);

describe('the clean-up of unfinished deletions', () => {
  it('puts the files back where their node is now', async () => {
    const { app, files } = appWithFilesSetAside('/a.adoc');
    await settleDeletedFiles(app);
    expect(files.putBack).toHaveBeenCalledWith({ value: '/a.adoc' });
    expect(files.discard).not.toHaveBeenCalled();
  });

  it('removes the files of a deleted node', async () => {
    const { app, files } = appWithFilesSetAside(null);
    await settleDeletedFiles(app);
    expect(files.discard).toHaveBeenCalledTimes(1);
    expect(files.putBack).not.toHaveBeenCalled();
  });

  it('puts a project back that is still there, removes one that was deleted, and keeps one it does not know', async () => {
    const project = (value: string) => ({ projectId: { value }, putBack: jest.fn(async () => {}), discard: jest.fn(async () => {}) });
    const [there, deleted, unknown] = [project('there'), project('deleted'), project('unknown')];
    const { app } = appWithFilesSetAside(null, undefined, [there, deleted, unknown]);
    const warn = jest.spyOn(app.log, 'warn');

    await settleDeletedFiles(app);

    expect([there.putBack, there.discard].map((step) => step.mock.calls.length)).toEqual([1, 0]);
    expect([deleted.putBack, deleted.discard].map((step) => step.mock.calls.length)).toEqual([0, 1]);
    expect([unknown.putBack, unknown.discard].map((step) => step.mock.calls.length)).toEqual([0, 0]);
    expect(warn).toHaveBeenCalledWith(expect.objectContaining({ projectId: 'unknown' }), expect.any(String));
  });

  it('does not keep the API from starting when the storage fails', async () => {
    const { app } = appWithFilesSetAside(null, jest.fn().mockRejectedValue(new Error('disk')));
    const warn = jest.spyOn(app.log, 'warn');
    await settleDeletedFiles(app);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('runs again and again, never twice at once, until the app closes', async () => {
    // Only the interval is faked: Fastify's boot runs on the real timers and immediates.
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'] });
    try {
      const { promise, resolve } = Promise.withResolvers<never[]>();
      const listSetAside = jest.fn(() => promise);
      const { app } = appWithFilesSetAside(null, listSetAside);
      await app.register(deletedFilesCleanUp);
      await app.ready();
      await jest.advanceTimersByTimeAsync(DELETED_FILES_INTERVAL_MS * 2);
      expect(listSetAside).toHaveBeenCalledTimes(1);
      resolve([]);
      await new Promise((done) => setImmediate(done));
      await jest.advanceTimersByTimeAsync(DELETED_FILES_INTERVAL_MS);
      expect(listSetAside).toHaveBeenCalledTimes(2);
      await app.close();
      jest.advanceTimersByTime(DELETED_FILES_INTERVAL_MS * 2);
      expect(listSetAside).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('does nothing in a server without a database', async () => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'] });
    try {
      const app = Fastify();
      const warn = jest.spyOn(app.log, 'warn');
      await app.register(deletedFilesCleanUp);
      await app.ready();
      await pass(DELETED_PROJECTS_INTERVAL_MS * 2);
      expect(warn).not.toHaveBeenCalled();
      await app.close();
    } finally {
      jest.useRealTimers();
    }
  });

  describe('while the database still holds what a process that died was deleting', () => {
    beforeEach(() => {
      jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'] });
    });
    afterEach(() => { jest.useRealTimers(); });

    it('gives a project its files back within seconds after the database lets go of it, and says once that it waits', async () => {
      const project = { projectId: { value: 'there' }, putBack: jest.fn(async () => {}), discard: jest.fn(async () => {}) };
      const { app, files } = appWithFilesSetAside(null, undefined, [project]);
      const whileThere = jest.mocked(app.repos.project.whileThere);
      const letsGo = whileThere.getMockImplementation();
      whileThere.mockRejectedValue(new Error('held by another transaction'));
      const warn = jest.spyOn(app.log, 'warn');
      await app.register(deletedFilesCleanUp);
      await app.ready();

      await pass(DELETED_PROJECTS_INTERVAL_MS * 3);
      expect(whileThere).toHaveBeenCalledTimes(3);
      expect(project.putBack).not.toHaveBeenCalled();
      expect(warn).toHaveBeenCalledTimes(1);

      whileThere.mockImplementation(letsGo);
      await pass(DELETED_PROJECTS_INTERVAL_MS);
      expect(project.putBack).toHaveBeenCalledTimes(1);
      expect(files.discard).toHaveBeenCalledTimes(1);
      await app.close();
    });

    it('looks at files again within seconds only as long as some are not settled', async () => {
      const { app, files } = appWithFilesSetAside('/a.adoc');
      const { listSetAside } = app.stores.fileStore;
      jest.mocked(app.repos.fileNode.whileInPlace).mockRejectedValueOnce(new Error('held by another transaction'));
      await app.register(deletedFilesCleanUp);
      await app.ready();

      await pass(DELETED_PROJECTS_INTERVAL_MS);
      expect(files.putBack).not.toHaveBeenCalled();
      await pass(DELETED_PROJECTS_INTERVAL_MS);
      expect(files.putBack).toHaveBeenCalledTimes(1);
      await pass(DELETED_PROJECTS_INTERVAL_MS * 10);
      expect(listSetAside).toHaveBeenCalledTimes(2);
      await app.close();
    });

    it('leaves files that the disk does not let it settle to the ordinary interval, and says so each time', async () => {
      const { app, files } = appWithFilesSetAside('/a.adoc');
      files.putBack.mockRejectedValue(new Error('disk'));
      const warn = jest.spyOn(app.log, 'warn');
      await app.register(deletedFilesCleanUp);
      await app.ready();

      await pass(DELETED_FILES_INTERVAL_MS);
      expect([files.putBack.mock.calls.length, warn.mock.calls.length]).toEqual([1, 1]);
      await pass(DELETED_FILES_INTERVAL_MS);
      expect([files.putBack.mock.calls.length, warn.mock.calls.length]).toEqual([2, 2]);
      await app.close();
    });
  });
});
