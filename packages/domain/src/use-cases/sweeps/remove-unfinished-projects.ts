import type { Logger } from '../../ports/observability/logger';
import type { UnfinishedProjects } from '../../ports/project/unfinished-projects';
import type { ProjectFileStore } from '../../ports/storage/project-file-store';
import type { Clock } from '../../ports/time/clock';
import type { ProjectId } from '../../value-objects/ids/project-id';
import { daysBefore } from './cutoff';

/** What removing unfinished projects needs. */
export interface RemoveUnfinishedProjectsDependencies {
  /** The projects nobody got. */
  readonly projects: UnfinishedProjects;
  /** Their stored files. */
  readonly fileStore: Pick<ProjectFileStore, 'removeProject'>;
  /** For how many days such a project is kept, so that how it ended can still be read. */
  readonly days: number;
  /** Most projects deleted at a time. */
  readonly batchSize: number;
  /** The time of the run. */
  readonly clock: Clock;
  /** Sink for a step that failed. */
  readonly logger: Logger;
}

/** What one run removed. */
export interface RemovedUnfinishedProjects {
  /** Access tokens of imports that ended without a project. */
  readonly credentials: number;
  /** Projects nobody got. */
  readonly projects: number;
}

/** How old the token of an import that was never queued has to be. Queuing it takes moments, so this one never will be. */
const UNQUEUED_AFTER_MS = 3_600_000;

/**
 * Removes what an import or a creation left behind when it failed or its process died: the access token of a failed
 * import at once, that of an import that was never queued after an hour, and the project itself after some days.
 *
 * A copy is removed only when it stopped before its first folder was stored. One that stopped later has files and no
 * failed import, just like a project that lost its owner, so it stays.
 */
export class RemoveUnfinishedProjectsUseCase {
  /**
   * @param deps - The projects, their files, how long they are kept, and the clock.
   */
  constructor(private readonly deps: RemoveUnfinishedProjectsDependencies) {}

  /**
   * Runs once. A step that fails is logged, and the others still run: a project that cannot be deleted now is tried
   * again on the next run.
   *
   * @returns How many tokens and projects were removed.
   */
  async execute(): Promise<RemovedUnfinishedProjects> {
    const { projects, days, clock } = this.deps;
    const now = clock.now();
    const failed = await this.attempt('deleting the access tokens of failed imports failed', () => projects.dropCredentials());
    const unqueued = await this.attempt('deleting the access tokens of imports that never started failed', () =>
      projects.dropUnqueuedCredentials(new Date(now.getTime() - UNQUEUED_AFTER_MS)));
    return { credentials: (failed ?? 0) + (unqueued ?? 0), projects: await this.removeProjects(daysBefore(now, days)) };
  }

  /** Deletes every project given up by a moment, each with its files before the next one, and counts them. */
  private async removeProjects(before: Date): Promise<number> {
    const { projects, batchSize } = this.deps;
    const kept: ProjectId[] = [];
    let removed = 0;
    let batch: readonly ProjectId[];
    do {
      batch = (await this.attempt('finding unfinished projects failed', () => projects.findAbandoned(before, batchSize, kept))) ?? [];
      for (const projectId of batch) {
        if (await this.removeProject(projectId, before)) removed += 1;
        else kept.push(projectId);
      }
    } while (batch.length >= batchSize);
    return removed;
  }

  /** Deletes a project and then its files, and tells whether the project is gone. */
  private async removeProject(projectId: ProjectId, before: Date): Promise<boolean> {
    const about = { projectId: projectId.value };
    const isDeleted = await this.attempt('deleting an unfinished project failed', () => this.deps.projects.deleteAbandoned(projectId, before), about);
    if (isDeleted !== true) return false;
    await this.attempt('deleting the files of an unfinished project failed', () => this.deps.fileStore.removeProject(projectId), about);
    return true;
  }

  /** Runs a step, or logs why it failed and what it was about. */
  private async attempt<T>(failure: string, step: () => Promise<T>, about?: Record<string, unknown>): Promise<T | undefined> {
    try {
      return await step();
    } catch (error) {
      this.deps.logger.warn(failure, { ...about, error });
      return undefined;
    }
  }
}
