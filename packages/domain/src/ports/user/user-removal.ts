import type { AgentEditSession } from '../../entities/agent/agent-edit-session';
import type { AgentGrant } from '../../entities/agent/agent-grant';
import type { AuditLog } from '../../entities/audit-log';
import type { UserNotFoundError } from '../../errors/auth/user-not-found';
import type { PermissionDeniedError } from '../../errors/common/permission-denied';
import type { Result } from '../../types/result';
import type { ProjectId } from '../../value-objects/ids/project-id';
import type { UserId } from '../../value-objects/ids/user-id';

/** A project whose only owner was removed, now owned by the administrator who removed them. */
export interface TakenOverProject {
  /** Which project. */
  readonly id: ProjectId;
  /** Its name at that moment. */
  readonly name: string;
}

/** What went with an account. */
export interface RemovedAccount {
  /** The projects that the administrator owns now. */
  readonly takenOver: readonly TakenOverProject[];
  /** Every project the person was in, those taken over included. */
  readonly memberOf: readonly ProjectId[];
  /** The grants that were live, as revoked. They are no longer stored. */
  readonly grants: readonly AgentGrant[];
  /** What the person's agents had open. It is no longer stored. */
  readonly editSessions: readonly AgentEditSession[];
}

/** Removes an account with everything that hangs on it. */
export interface UserRemoval {
  /**
   * Makes the actor the owner of every project that would have none, ends the person's agent grants and
   * sessions, deletes the account and writes the audit entry: all of it, or nothing. Which projects these are
   * is found out while nobody can add the person to another one, and no other owner can leave unnoticed.
   *
   * @param actorId - The administrator who removes the account.
   * @param targetId - Whose account goes.
   * @param at - When.
   * @param describe - Builds the audit entry from the projects taken over; it may be called again when the
   *   work has to start over.
   * @returns What went with the account; `PermissionDeniedError` when the actor is no administrator any more,
   *   `UserNotFoundError` when the account is already gone.
   * @throws {Error} Only on a storage failure; nothing has changed then.
   */
  remove(
    actorId: UserId,
    targetId: UserId,
    at: Date,
    describe: (takenOver: readonly TakenOverProject[]) => AuditLog,
  ): Promise<Result<RemovedAccount, PermissionDeniedError | UserNotFoundError>>;
}
