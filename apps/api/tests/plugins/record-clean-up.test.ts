import { ProjectId } from '@asciidocollab/domain';
import Fastify from 'fastify';
import { createConfig } from '../../src/config/schema';
import { recordCleanUp, runRecordCleanUp } from '../../src/plugins/record-clean-up';
import { decorateApp } from '../helpers/decorate-app';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** Unfinished projects of which there are none. */
function unfinishedProjectsStub() {
  return {
    dropCredentials: jest.fn().mockResolvedValue(0),
    dropUnqueuedCredentials: jest.fn().mockResolvedValue(0),
    findAbandoned: jest.fn().mockResolvedValue([]),
    deleteAbandoned: jest.fn().mockResolvedValue(true),
  };
}

/** An app with the default settings, apart from the given interval, whose clean-ups are counted. */
function appCleaning(deleteBatch: jest.Mock, intervalMinutes = 60, unfinished = unfinishedProjectsStub()) {
  const app = Fastify();
  decorateApp(app, 'config', { cleanUp: { ...createConfig().get('cleanUp'), intervalMinutes } });
  decorateApp(app, 'repos', { expiredRecords: { deleteBatch }, unfinishedProjects: unfinished });
  decorateApp(app, 'stores', { fileStore: { removeProject: jest.fn().mockResolvedValue(undefined) } });
  return app;
}

/** How many clean-ups were started. */
const runs = (deleteBatch: jest.Mock) => deleteBatch.mock.calls.filter(([kind]) => kind === 'sessions').length;

describe('the clean-up of old records', () => {
  it('uses the configured days and batch size, and logs what it deleted', async () => {
    const deleteBatch = jest.fn(async (kind: string) => (kind === 'routineAgentActivity' ? 3 : 0));
    const app = appCleaning(deleteBatch);
    const info = jest.spyOn(app.log, 'info');
    await runRecordCleanUp(app);
    expect(info).toHaveBeenCalledWith({ deleted: { routineAgentActivity: 3 } }, 'deleted old records');
    const cutoffs = new Map(deleteBatch.mock.calls.map((call: unknown[]) => [call[0], call]));
    const [, before, limit] = cutoffs.get('readNotifications') ?? [];
    expect(limit).toBe(1000);
    if (!(before instanceof Date)) throw new Error('no cutoff');
    expect(Math.abs(Date.now() - 30 * DAY_MS - before.getTime())).toBeLessThan(5000);
  });

  it('removes projects nobody got and the access tokens of failed imports, and logs how many', async () => {
    const project = ProjectId.create('550e8400-e29b-41d4-a716-446655440002');
    const unfinished = unfinishedProjectsStub();
    unfinished.dropCredentials.mockResolvedValue(1);
    unfinished.dropUnqueuedCredentials.mockResolvedValue(1);
    unfinished.findAbandoned.mockResolvedValue([project]);
    const app = appCleaning(jest.fn().mockResolvedValue(0), 60, unfinished);
    const info = jest.spyOn(app.log, 'info');

    await runRecordCleanUp(app);

    expect(info.mock.calls).toEqual([[{ removed: { credentials: 2, projects: 1 } }, 'removed unfinished projects']]);
    expect(app.stores.fileStore.removeProject).toHaveBeenCalledWith(project);
    const [[before, limit]] = unfinished.findAbandoned.mock.calls;
    expect(limit).toBe(1000);
    expect(Math.abs(Date.now() - 7 * DAY_MS - before.getTime())).toBeLessThan(5000);
  });

  it('goes on when a kind of record or the unfinished projects cannot be read', async () => {
    const unfinished = unfinishedProjectsStub();
    unfinished.dropCredentials.mockRejectedValue(new Error('unreachable'));
    const app = appCleaning(jest.fn().mockRejectedValue(new Error('unreachable')), 60, unfinished);
    const warn = jest.spyOn(app.log, 'warn');

    await runRecordCleanUp(app);

    expect(warn).toHaveBeenCalledWith({ err: expect.any(Error) }, 'deleting the access tokens of failed imports failed');
    expect(unfinished.findAbandoned).toHaveBeenCalled();
  });

  it('keeps each kind of record for its own time by default', () => {
    expect(createConfig().get('cleanUp')).toEqual({
      intervalMinutes: 60,
      batchSize: 1000,
      agentChangeMarkerDays: 30,
      unfinishedProjectDays: 7,
      retentionDays: {
        routineAgentActivity: 90,
        readNotifications: 30,
        notifications: 90,
        decidedActions: 90,
        emptyProposals: 90,
        agentUsage: 90,
        unapprovedAgentClients: 30,
        invitations: 90,
        gitOperations: 90,
      },
    });
  });

  it('refuses a batch so large that its statement would have too many parameters', () => {
    const config = createConfig();
    config.set('cleanUp.batchSize', 10_000);
    expect(() => config.validate()).not.toThrow(/batchSize/);
    config.set('cleanUp.batchSize', 10_001);
    expect(() => config.validate()).toThrow(/batchSize/);
  });

  it('reads the numbers from the environment and refuses one below 1', () => {
    process.env.ASCIIDOCOLLAB_CLEAN_UP_AGENT_READS_DAYS = '7';
    process.env.ASCIIDOCOLLAB_CLEAN_UP_AGENT_CHANGE_MARKERS_DAYS = '4';
    try {
      expect(createConfig().get('cleanUp')).toMatchObject({ retentionDays: { routineAgentActivity: 7, notifications: 90 }, agentChangeMarkerDays: 4 });
      process.env.ASCIIDOCOLLAB_CLEAN_UP_AGENT_READS_DAYS = '0';
      expect(() => createConfig().validate()).toThrow(/routineAgentActivity/);
    } finally {
      delete process.env.ASCIIDOCOLLAB_CLEAN_UP_AGENT_READS_DAYS;
      delete process.env.ASCIIDOCOLLAB_CLEAN_UP_AGENT_CHANGE_MARKERS_DAYS;
    }
  });

  describe('on its timer', () => {
    // Only the interval is faked: Fastify's boot runs on the real timers and immediates.
    beforeEach(() => jest.useFakeTimers({ doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'queueMicrotask'] }));
    afterEach(() => jest.useRealTimers());

    it('runs at every interval until the server closes', async () => {
      const deleteBatch = jest.fn().mockResolvedValue(0);
      const app = appCleaning(deleteBatch, 5);
      await app.register(recordCleanUp);
      await app.ready();
      await jest.advanceTimersByTimeAsync(10 * MINUTE_MS);
      expect(runs(deleteBatch)).toBe(2);
      await app.close();
      await jest.advanceTimersByTimeAsync(10 * MINUTE_MS);
      expect(runs(deleteBatch)).toBe(2);
    });

    it('starts no second one while the first still runs', async () => {
      const first = Promise.withResolvers<number>();
      const deleteBatch = jest.fn().mockResolvedValue(0).mockReturnValueOnce(first.promise);
      const app = appCleaning(deleteBatch, 5);
      await app.register(recordCleanUp);
      await app.ready();
      await jest.advanceTimersByTimeAsync(15 * MINUTE_MS);
      expect(runs(deleteBatch)).toBe(1);
      first.resolve(0);
      await jest.advanceTimersByTimeAsync(5 * MINUTE_MS);
      expect(runs(deleteBatch)).toBe(2);
      await app.close();
    });

    it('does not run without pause when the interval is longer than a timer can wait', async () => {
      const deleteBatch = jest.fn().mockResolvedValue(0);
      const app = appCleaning(deleteBatch, 1_000_000);
      await app.register(recordCleanUp);
      await app.ready();
      await jest.advanceTimersByTimeAsync(MINUTE_MS);
      expect(runs(deleteBatch)).toBe(0);
      await app.close();
    });
  });
});
