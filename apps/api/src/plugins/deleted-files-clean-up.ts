import fp from 'fastify-plugin';
import type { FastifyInstance } from 'fastify';
import { SettleProjectsSetAsideUseCase, SettleSetAsideFilesUseCase, type Logger, type SettledFiles } from '@asciidocollab/domain';

/**
 * How often projects of unfinished deletions are looked for, in ms. Nobody can open a file of such a project until it
 * has its files back, and looking is one listing of one folder.
 */
export const DELETED_PROJECTS_INTERVAL_MS = 5000;

/** How often files of other unfinished deletions are looked for, in ms: that is one listing for every project. */
export const DELETED_FILES_INTERVAL_MS = 600_000;

/** What a look found; nothing when it failed. */
const NOTHING: SettledFiles = { putBack: 0, removed: 0, unsettled: 0 };

/**
 * Settles the files of deletions that a process did not live to finish: back to a node or a project that is still
 * there, gone with one that is not.
 */
class DeletedFilesSettler {
  private readonly told = new Set<string>();
  private readonly deletedProjects: SettleProjectsSetAsideUseCase;
  private readonly deletedFiles: SettleSetAsideFilesUseCase;

  /** @param app - The Fastify instance with the repositories and the stores. */
  constructor(private readonly app: FastifyInstance) {
    const { fileNode: fileNodeRepo, project: projectRepo, auditLog: auditLogRepo } = app.repos;
    const { fileStore } = app.stores;
    const logger: Logger = { warn: (message, meta) => this.warnOnce(message, meta) };
    this.deletedProjects = new SettleProjectsSetAsideUseCase({ projectRepo, auditLogRepo, fileStore, logger });
    this.deletedFiles = new SettleSetAsideFilesUseCase({ fileNodeRepo, projectRepo, fileStore, logger });
  }

  /** Settles whole projects. */
  projects(): Promise<SettledFiles> {
    return this.settle('projects', this.deletedProjects);
  }

  /** Settles files and folders. */
  files(): Promise<SettledFiles> {
    return this.settle('files', this.deletedFiles);
  }

  /** Runs one of the two, and logs what it did or why it could not. */
  private async settle(of: 'projects' | 'files', useCase: { execute(): Promise<SettledFiles> }): Promise<SettledFiles> {
    try {
      const settled = await useCase.execute();
      const { putBack, removed } = settled;
      if (putBack + removed > 0) this.app.log.info({ of, putBack, removed }, 'settled the files of unfinished deletions');
      return settled;
    } catch (error) {
      this.warnOnce('could not look for the files of unfinished deletions', { of, error });
      return NOTHING;
    }
  }

  /** Has every problem that is still met logged once more. */
  tellAgain(): void {
    this.told.clear();
  }

  /** Logs a problem the first time only, as the same one is met again every few seconds. */
  private warnOnce(message: string, meta: Readonly<Record<string, unknown>> | undefined): void {
    const { error, ...about }: Record<string, unknown> = { ...meta };
    const problem = JSON.stringify([message, about]);
    if (this.told.has(problem)) return;
    this.told.add(problem);
    this.app.log.warn({ ...about, err: error }, message);
  }
}

/**
 * Settles all there is, once. Run before the API listens, so that nobody finds a file without its content.
 *
 * @param app - The Fastify instance with the repositories and the stores.
 * @returns Resolves once it is done or its failure logged.
 */
export async function settleDeletedFiles(app: FastifyInstance): Promise<void> {
  const settler = new DeletedFilesSettler(app);
  // Projects first: the files of their nodes can be in the folder that comes back.
  await settler.projects();
  await settler.files();
}

/**
 * Settles them on a fixed interval, never twice at once: projects each time, files when their own interval is over or
 * the database still held some the last time. What the disk refused waits for that interval, and is logged again then.
 * The timer keeps no process alive and is cleared on close.
 *
 * @param app - The Fastify instance with the repositories and the stores.
 */
async function plugin(app: FastifyInstance): Promise<void> {
  let settler: DeletedFilesSettler | undefined;
  let isRunning = false;
  let filesAreDueAt = 0;
  let areFilesHeld = false;
  const look = async (): Promise<void> => {
    // They are added to the app after this plugin, and a server without a database has none.
    if (!app.hasDecorator('repos')) return;
    settler ??= new DeletedFilesSettler(app);
    const isDue = Date.now() >= filesAreDueAt;
    if (isDue) {
      filesAreDueAt = Date.now() + DELETED_FILES_INTERVAL_MS;
      settler.tellAgain();
    }
    await settler.projects();
    if (!isDue && !areFilesHeld) return;
    const { unsettled } = await settler.files();
    areFilesHeld = unsettled > 0;
  };
  const timer = setInterval(() => {
    if (isRunning) return;
    isRunning = true;
    void look().finally(() => {
      isRunning = false;
    });
  }, DELETED_PROJECTS_INTERVAL_MS);
  timer.unref();
  app.addHook('onClose', (_instance, done) => {
    clearInterval(timer);
    done();
  });
}

/** Fastify plugin that finishes what a process ended in the middle of. */
export const deletedFilesCleanUp = fp(plugin, { name: 'deleted-files-clean-up' });
