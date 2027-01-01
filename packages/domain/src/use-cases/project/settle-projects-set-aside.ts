import type { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import type { Logger } from '../../ports/observability/logger';
import type { ProjectRepository } from '../../ports/project/project.repository';
import type { ProjectFileStore, ProjectSetAside } from '../../ports/storage/project-file-store';
import type { ProjectId } from '../../value-objects/ids/project-id';
import type { SettledFiles } from '../file-tree/settle-set-aside-files';

/** How long to wait for a deletion under way, in ms: one that is takes care of its files itself. */
const DELETION_WAIT_MS = 1000;

/** The entry a deletion saves in the audit log together with itself, and the only trace the database keeps of a deleted project. */
export const PROJECT_DELETED = 'project.deleted';

/**
 * Settles what processes left that ended in the middle of deleting a project: its files go back when it is still
 * there, and away when this database deleted it.
 */
export class SettleProjectsSetAsideUseCase {
  /** @param dependencies - The stores that know the projects, their deletions and their files, and a log for failures. */
  constructor(
    private readonly dependencies: {
      /** Knows the projects that are there. */
      readonly projectRepo: Pick<ProjectRepository, 'whileThere'>;
      /** Knows which were deleted. */
      readonly auditLogRepo: Pick<AuditLogRepository, 'findWithFilters'>;
      /** Holds the files. */
      readonly fileStore: Pick<ProjectFileStore, 'listProjectsSetAside'>;
      /** Told of each that could not be settled. */
      readonly logger?: Logger;
    },
  ) {}

  /**
   * Settles all there is. A project that the database neither has nor ever deleted keeps its files set aside: the
   * database may be the wrong one.
   *
   * @returns How many projects got their files back, of how many they were removed, and how many are still to be settled.
   * @throws {Error} When the files can not be listed.
   */
  async execute(): Promise<SettledFiles> {
    const settled = { putBack: 0, removed: 0, unsettled: 0 };
    for (const files of await this.dependencies.fileStore.listProjectsSetAside()) {
      const outcome = await this.settle(files);
      if (outcome !== null) settled[outcome] += 1;
    }
    return settled;
  }

  /** Settles one project, and tells what became of its files; null when they are kept set aside. */
  private async settle(files: ProjectSetAside): Promise<keyof SettledFiles | null> {
    const { projectRepo, logger } = this.dependencies;
    const about = { projectId: files.projectId.value };
    try {
      if (await projectRepo.whileThere(files.projectId, () => files.putBack(), DELETION_WAIT_MS)) return 'putBack';
      if (await this.wasDeletedHere(files.projectId)) {
        await files.discard();
        return 'removed';
      }
      logger?.warn('The files of a project are marked as deleted, but this database knows nothing of it; they are kept', about);
      return null;
    } catch (error) {
      logger?.warn('Could not settle the files of a project whose deletion did not finish; trying again later', { ...about, error });
      return 'unsettled';
    }
  }

  private async wasDeletedHere(projectId: ProjectId): Promise<boolean> {
    const filters = { actionType: PROJECT_DELETED, resourceId: projectId.value };
    const { total } = await this.dependencies.auditLogRepo.findWithFilters(filters, { page: 1, limit: 1 });
    return total > 0;
  }
}
