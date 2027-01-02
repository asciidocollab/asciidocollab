import type { AuditLog } from '../../../src/entities/audit-log';
import { ProjectMember } from '../../../src/entities/project-member';
import { UserNotFoundError } from '../../../src/errors/auth/user-not-found';
import { PermissionDeniedError } from '../../../src/errors/common/permission-denied';
import type { AuditLogRepository } from '../../../src/ports/admin/audit-log.repository';
import type { AgentEditSessionRepository } from '../../../src/ports/agent/agent-edit-session.repository';
import type { AgentGrantRepository } from '../../../src/ports/agent/agent-grant.repository';
import type { ProjectMemberRepository } from '../../../src/ports/project/project-member.repository';
import type { SessionRepository } from '../../../src/ports/user/session.repository';
import type { RemovedAccount, TakenOverProject, UserRemoval } from '../../../src/ports/user/user-removal';
import type { UserRepository } from '../../../src/ports/user/user.repository';
import type { Result } from '../../../src/types/result';
import type { UserId } from '../../../src/value-objects/ids/user-id';
import { Role } from '../../../src/value-objects/identity/role';

/** The stores an account hangs in. */
export interface AccountStores {
  readonly users: UserRepository;
  readonly members: ProjectMemberRepository;
  readonly sessions: SessionRepository;
  readonly grants: AgentGrantRepository;
  readonly editSessions: AgentEditSessionRepository;
  readonly auditLogs: AuditLogRepository;
}

/** In-memory `UserRemoval` over the other in-memory stores. */
export class InMemoryUserRemoval implements UserRemoval {
  constructor(private readonly stores: AccountStores) {}

  async remove(
    actorId: UserId,
    targetId: UserId,
    at: Date,
    describe: (takenOver: readonly TakenOverProject[]) => AuditLog,
  ): Promise<Result<RemovedAccount, PermissionDeniedError | UserNotFoundError>> {
    const { users, members, sessions, grants, editSessions, auditLogs } = this.stores;
    const actor = await users.findById(actorId);
    if (!actor?.isAdmin) return { success: false, error: new PermissionDeniedError() };
    if (!(await users.findById(targetId))) return { success: false, error: new UserNotFoundError(targetId.value) };

    const memberships = await members.findByUserId(targetId);
    const takenOver = await members.findSoleOwnerProjects(targetId);
    for (const { id } of takenOver) await members.addMember(new ProjectMember(id, actorId, Role.create('owner'), at));
    for (const { projectId } of memberships) await members.removeMember(projectId, targetId);
    const ended = {
      takenOver,
      memberOf: memberships.map(({ projectId }) => projectId),
      editSessions: await editSessions.closeAll({ kind: 'user', userId: targetId }, at),
      grants: await grants.revokeAllForUser(targetId, 'ACCOUNT_DELETED', at),
    };
    await sessions.deleteByUserId(targetId);
    await users.delete(targetId);
    await auditLogs.save(describe(takenOver));
    return { success: true, value: ended };
  }
}
