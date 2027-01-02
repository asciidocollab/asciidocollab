import type { EndAgentGrant } from '../../services/end-agent-grant';
import { UserId } from '../../value-objects/ids/user-id';
import type { ProjectEventPublisher } from '../../ports/events/project-event-publisher';
import type { CollaborativeAccessChecker } from '../../ports/storage/collaborative-access-checker';
import type { Logger } from '../../ports/observability/logger';
import type { Clock } from '../../ports/time/clock';
import { UserRepository } from '../../ports/user/user.repository';
import type { RemovedAccount, TakenOverProject, UserRemoval } from '../../ports/user/user-removal';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import { CannotRemoveSelfError } from '../../errors/members/cannot-remove-self';
import { CannotRemoveLastAdminError } from '../../errors/members/cannot-remove-last-admin';
import { UserNotFoundError } from '../../errors/auth/user-not-found';
import { DomainError } from '../../errors/domain-error';
import { Result } from '../../types/result';
import { recheckOpenAccess } from '../recheck-open-access';
import { auditEntryOf } from '../audit-recording';

/** What the removal of a user changed for the administrator. */
export interface RemoveUserResult {
  /** Every project that had no other owner and now belongs to the administrator. */
  projectsTransferred: readonly TakenOverProject[];
}

/** Removes a user account for good; the administrator takes over the projects that would have no owner. */
export class RemoveUserUseCase {
  /**
   * @param userRepo - Tells who may remove whom.
   * @param userRemoval - Removes the account with everything that hangs on it, in one step.
   * @param endAgentGrant - Ends what the person's agents have open.
   * @param events - Tells the person's projects that their members changed.
   * @param access - Ends what the person has open, and gives the administrator the rights of an owner in theirs.
   * @param clock - Time of the removal.
   * @param logger - Receives what failed after the account was gone.
   */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly userRemoval: UserRemoval,
    private readonly endAgentGrant: EndAgentGrant,
    private readonly events: ProjectEventPublisher,
    private readonly access: CollaborativeAccessChecker,
    private readonly clock: Clock,
    private readonly logger?: Logger,
  ) {}

  /**
   * Removes the target user and makes the actor the owner of their sole-owner projects. Everything stored
   * changes in one step; only then is open work closed, as that cannot be taken back.
   *
   * @param actorId - ID of the administrator performing the removal.
   * @param targetId - ID of the user to remove.
   * @returns The projects transferred, or `PermissionDeniedError`, `CannotRemoveSelfError`,
   *   `UserNotFoundError` or `CannotRemoveLastAdminError`.
   * @throws {Error} Only on a storage failure; nothing has changed then.
   */
  async execute(actorId: UserId, targetId: UserId): Promise<Result<RemoveUserResult, DomainError>> {
    const actor = await this.userRepo.findById(actorId);
    if (!actor?.isAdmin) {
      return { success: false, error: new PermissionDeniedError() };
    }

    if (actorId.value === targetId.value) {
      return { success: false, error: new CannotRemoveSelfError() };
    }

    const target = await this.userRepo.findById(targetId);
    if (!target) {
      return { success: false, error: new UserNotFoundError(targetId.value) };
    }

    if (target.isAdmin) {
      const adminCount = await this.userRepo.countAdmins();
      if (adminCount <= 1) {
        return { success: false, error: new CannotRemoveLastAdminError() };
      }
    }

    const at = this.clock.now();
    const removed = await this.userRemoval.remove(actorId, targetId, at, (takenOver) =>
      auditEntryOf(
        {
          actorId,
          projectId: null,
          action: 'user.removed',
          resourceType: 'User',
          resourceId: targetId.value,
          metadata: { projectIdsTransferred: takenOver.map(({ id }) => id.value) },
        },
        at,
      ),
    );
    if (!removed.success) return removed;

    await this.closeWhatWasOpen(actorId, targetId, removed.value);
    return { success: true, value: { projectsTransferred: removed.value.takenOver } };
  }

  /** The account is gone by now, so a failure is logged and the removal still counts. */
  private async closeWhatWasOpen(actorId: UserId, targetId: UserId, removed: RemovedAccount): Promise<void> {
    void recheckOpenAccess(this.access, { userId: targetId }, this.logger);
    for (const { id } of removed.takenOver) void recheckOpenAccess(this.access, { userId: actorId, projectId: id }, this.logger);
    try {
      // Whoever holds an event stream of these projects is asked again for the membership.
      for (const projectId of removed.memberOf) this.events.publish(projectId, { type: 'members-changed' });
      await this.endAgentGrant.settleDeletedAccount(targetId, removed, { actorId });
    } catch (error) {
      this.logger?.warn('could not close everything a removed user had open', { error, userId: targetId.value });
    }
  }
}
