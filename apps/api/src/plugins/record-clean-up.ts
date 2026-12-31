import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { RemoveUnfinishedProjectsUseCase, SweepExpiredRecordsUseCase } from '@asciidocollab/domain';
import type { Logger } from '@asciidocollab/domain';
import { SystemClock } from '@asciidocollab/infrastructure';

const MINUTE_MS = 60_000;

/** The longest wait a timer takes; anything longer would fire at once, over and over. */
const TIMER_MAX_MS = 2 ** 31 - 1;

/**
 * Runs one clean-up of old records and logs what it deleted.
 *
 * @param app - The Fastify instance with the configuration, the repositories and the file store.
 * @returns Resolves once every kind was cleaned up or its failure logged.
 */
export async function runRecordCleanUp(app: FastifyInstance): Promise<void> {
  const { retentionDays, batchSize, unfinishedProjectDays } = app.config.cleanUp;
  const clock = new SystemClock();
  const logger: Logger = { warn: (message, { error, ...meta } = {}) => app.log.warn({ ...meta, err: error }, message) };
  const useCase = new SweepExpiredRecordsUseCase({
    records: app.repos.expiredRecords,
    retentionDays,
    batchSize,
    clock,
    logger,
  });
  const deleted = await useCase.execute();
  if (Object.keys(deleted).length > 0) app.log.info({ deleted }, 'deleted old records');

  const unfinished = new RemoveUnfinishedProjectsUseCase({
    projects: app.repos.unfinishedProjects,
    fileStore: app.stores.fileStore,
    days: unfinishedProjectDays,
    batchSize,
    clock,
    logger,
  });
  const removed = await unfinished.execute();
  if (removed.credentials > 0 || removed.projects > 0) app.log.info({ removed }, 'removed unfinished projects');
}

/**
 * Cleans up on a fixed interval, never twice at once. The timer keeps no process alive and is cleared on close.
 *
 * @param app - The Fastify instance with the configuration and the repositories.
 */
async function plugin(app: FastifyInstance): Promise<void> {
  let running = false;
  const cleanUp = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      await runRecordCleanUp(app);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void cleanUp(), Math.min(app.config.cleanUp.intervalMinutes * MINUTE_MS, TIMER_MAX_MS));
  timer.unref();
  app.addHook('onClose', (_instance, done) => {
    clearInterval(timer);
    done();
  });
}

/** Fastify plugin that deletes records and unfinished projects nobody deletes by hand, once they are old enough. */
export const recordCleanUp = fp(plugin, { name: 'record-clean-up' });
