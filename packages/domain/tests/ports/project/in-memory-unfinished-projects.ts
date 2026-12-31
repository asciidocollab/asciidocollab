import type { ProjectId, UnfinishedProjects } from '../../../src';

/**
 * In-memory `UnfinishedProjects`: each project is only when it was last touched, whether it
 * holds a token, and whether its import was never queued.
 */
export class InMemoryUnfinishedProjects implements UnfinishedProjects {
  /** The projects nobody got, by id. */
  readonly projects = new Map<string, { readonly id: ProjectId; readonly touchedAt: Date; credential: boolean; readonly unqueued?: boolean }>();

  async dropCredentials(projectId?: ProjectId): Promise<number> {
    const holders = [...this.projects.values()].filter(({ id, credential, unqueued }) => credential && unqueued !== true && (projectId === undefined || id.equals(projectId)));
    for (const holder of holders) holder.credential = false;
    return holders.length;
  }

  async discard(projectId: ProjectId): Promise<boolean> {
    return this.projects.delete(projectId.value);
  }

  async dropUnqueuedCredentials(before: Date): Promise<number> {
    const holders = [...this.projects.values()].filter(({ credential, unqueued, touchedAt }) => credential && unqueued === true && touchedAt <= before);
    for (const holder of holders) holder.credential = false;
    return holders.length;
  }

  async findAbandoned(before: Date, limit: number, except: readonly ProjectId[]): Promise<ProjectId[]> {
    return [...this.projects.values()]
      .filter(({ id, touchedAt }) => touchedAt <= before && !except.some((other) => other.equals(id)))
      .slice(0, limit)
      .map(({ id }) => id);
  }

  async deleteAbandoned(projectId: ProjectId, before: Date): Promise<boolean> {
    const project = this.projects.get(projectId.value);
    return project !== undefined && project.touchedAt <= before && this.projects.delete(projectId.value);
  }
}
