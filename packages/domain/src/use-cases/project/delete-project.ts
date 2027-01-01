import type { EndAgentGrant } from '../../services/end-agent-grant';
import type { AuditLog } from '../../entities/audit-log';
import { UserId } from '../../value-objects/ids/user-id';
import { ProjectId } from '../../value-objects/ids/project-id';
import { ProjectRepository } from '../../ports/project/project.repository';
import { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { ProjectFileStore, ProjectSetAside } from '../../ports/storage/project-file-store';
import { YjsStateStore } from '../../ports/storage/yjs-state-store';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import { ProjectNotFoundError } from '../../errors/project/project-not-found';
import { DomainError } from '../../errors/domain-error';
import { Result } from '../../types/result';
import { RequestContext } from '../../types/request-context';
import { auditEntryOf, recordAuthorizationDenial } from '../audit-recording';
import { disconnectPeople } from '../disconnect-people';
import { PROJECT_DELETED } from './settle-projects-set-aside';
import { Logger } from '../../ports/observability/logger';
import type { CollaborativeRoomCloser } from '../../ports/storage/collaborative-room-closer';
import type { PendingWebhookDeregistrationRepository } from '../../ports/git/pending-webhook-deregistration-repository';

/** How often the database is asked whether it deleted a project after all: a short restart's worth. */
const QUESTIONS = 5;

/** How long to wait for the end of a deletion it still holds, and before the next question, in ms. */
const MS_PER_QUESTION = 500;

/**
 * Permanently deletes a project and all its associated data.
 * Only members with the `owner` role may delete a project.
 */
export class DeleteProjectUseCase {
  /**
   * @param projectRepo - Reads and deletes the project.
   * @param projectMemberRepo - Checks the caller owns the project.
   * @param auditLogRepo - Records refused attempts; a deletion is recorded together with itself.
   * @param endAgentGrant - Takes the project out of every agent's grant before its rows are deleted.
   * @param fileStore - Removes the project's files, when wired.
   * @param yjsStateStore - Removes the project's collaborative state, when wired.
   * @param logger - Receives the non-fatal failures deletion carries on past.
   * @param webhookCleanup - Records a connected repository's provider webhook for the git worker to
   *   delete, before the deletion cascades away the rows it needs; omitted, no hook is cleaned up.
   * @param roomCloser - Disconnects the people who have the project open, when wired.
   * @param now - Reads the current time; overridden only by tests.
   */
  constructor(
    private readonly projectRepo: ProjectRepository,
    private readonly projectMemberRepo: ProjectMemberRepository,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly endAgentGrant: EndAgentGrant,
    private readonly fileStore?: ProjectFileStore,
    private readonly yjsStateStore?: YjsStateStore,
    private readonly logger?: Logger,
    private readonly webhookCleanup?: Pick<PendingWebhookDeregistrationRepository, 'recordForProject'>,
    private readonly roomCloser?: CollaborativeRoomCloser,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** Permanently deletes a project after verifying the actor holds the owner role. */
  async execute(
    actorId: UserId,
    projectId: ProjectId,
    context?: RequestContext,
  ): Promise<Result<void, DomainError>> {
    const project = await this.projectRepo.findById(projectId);
    if (!project) {
      return { success: false, error: new ProjectNotFoundError(projectId.value) };
    }

    const callerMembership = await this.projectMemberRepo.findByCompositeKey(projectId, actorId);
    if (callerMembership?.role.value !== 'owner') {
      await recordAuthorizationDenial(this.auditLogRepo, {
        actorId,
        projectId,
        resourceType: 'Project',
        resourceId: projectId.value,
        reason: 'not_authorized',
        context,
      }, this.logger);
      return { success: false, error: new PermissionDeniedError() };
    }

    await this.recordWebhookCleanup(projectId);
    await this.endAgentGrant.removeProject(projectId, { actorId, ...(context === undefined ? {} : { context }) });
    const aside = await this.deleteWithFiles(projectId, auditEntryOf({
      actorId,
      projectId: null,
      action: PROJECT_DELETED,
      resourceType: 'Project',
      resourceId: projectId.value,
      context,
    }));
    const { roomCloser } = this;
    if (roomCloser) void disconnectPeople('the deleted project', projectId, () => roomCloser.closeProject(projectId), this.logger);

    await this.removeFiles(projectId, aside);

    return { success: true, value: undefined };
  }

  /**
   * Deletes the project's records, with its files set aside while the database still holds them, and puts the files
   * back when the project stays. Should this process end before either, `SettleProjectsSetAsideUseCase` does it.
   *
   * @param projectId - Whose records and files go.
   * @param entry - What the audit log says of the deletion. It is saved together with it, as the clean-up goes by it.
   * @returns The files that were set aside; null when there were none or the disk refused.
   * @throws {Error} When the project could not be deleted.
   */
  private async deleteWithFiles(projectId: ProjectId, entry: AuditLog): Promise<ProjectSetAside | null> {
    let isLastStep = false;
    let aside: ProjectSetAside | null = null;
    const setAside = async (): Promise<void> => {
      isLastStep = true;
      try {
        aside = (await this.fileStore?.setProjectAside(projectId)) ?? null;
      } catch (error) {
        // They stay until the deletion is saved, so that a failure of the database costs nothing.
        this.logger?.warn('Could not set the files of a project aside for its deletion', { projectId: projectId.value, error });
      }
    };
    try {
      await this.projectRepo.deleteWithFiles(projectId, setAside, entry);
    } catch (error) {
      // The answer of a deletion that was saved can get lost.
      if (!isLastStep || (await this.isStillThere(projectId, aside))) throw error;
    }
    return aside;
  }

  /**
   * Asks whether a project whose deletion failed is still there, a few times when the database does not answer, and gives
   * it its files back if it is. Without an answer they stay set aside: `SettleProjectsSetAsideUseCase` asks on, while
   * files of a deleted project that were put back would stay for good.
   *
   * @returns False when it was deleted after all.
   */
  private async isStillThere(projectId: ProjectId, aside: ProjectSetAside | null): Promise<boolean> {
    let failure: unknown;
    for (let question = 1; question <= QUESTIONS; question += 1) {
      try {
        return (await this.projectRepo.whileThere(projectId, async () => aside?.putBack(), MS_PER_QUESTION)) !== null;
      } catch (error) {
        failure = error;
        await new Promise((resolve) => setTimeout(resolve, MS_PER_QUESTION));
      }
    }
    const about = { projectId: projectId.value, error: failure };
    this.logger?.warn('Could not find out whether a project was deleted, or give it its files back; they are settled later', about);
    return true;
  }

  /**
   * Removes the files of a deleted project, and then what is in their place: all of them when the disk refused to set
   * them aside, or what somebody saved who did not know of the deletion yet.
   */
  private async removeFiles(projectId: ProjectId, aside: ProjectSetAside | null): Promise<void> {
    const steps = [
      async () => aside?.discard(),
      async () => this.fileStore?.removeProject(projectId),
      async () => this.yjsStateStore?.deleteAllForProject(projectId),
    ];
    for (const step of steps) {
      try {
        await step();
      } catch (error) {
        this.logger?.warn('Could not remove all files of a deleted project', { projectId: projectId.value, error });
      }
    }
  }

  /**
   * Best-effort: a provider hook left behind only delivers to a webhook this server no longer knows
   * (and is refused), so a failure here never blocks the deletion — it is logged and dropped.
   */
  private async recordWebhookCleanup(projectId: ProjectId): Promise<void> {
    if (this.webhookCleanup === undefined) return;
    try {
      await this.webhookCleanup.recordForProject(projectId, this.now());
    } catch (error) {
      this.logger?.warn('Could not record the project webhook for deregistration', {
        projectId: projectId.value,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
}
