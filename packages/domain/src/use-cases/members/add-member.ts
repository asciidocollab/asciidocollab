import { ProjectMember } from '../../entities/project-member';
import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';
import { ProjectId } from '../../value-objects/ids/project-id';
import { Role } from '../../value-objects/identity/role';
import { UserRepository } from '../../ports/user/user.repository';
import { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { Logger } from '../../ports/observability/logger';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import { UserNotFoundError } from '../../errors/auth/user-not-found';
import { ProjectMemberAlreadyExistsError } from '../../errors/members/project-member-already-exists';
import { DomainError } from '../../errors/domain-error';
import type { EmailVerificationRequirement } from '../../services/agent-owner-verification';
import { RequestContext } from '../../types/request-context';
import { Result } from '../../types/result';
import { auditEntryOf } from '../audit-recording';
import { requireGitRole } from '../git/git-role-guard';

/** What adding a member needs to know. */
export interface AddMemberInput {
  /** The owner who adds the person. */
  readonly actorId: UserId;
  /** The project the person joins. */
  readonly projectId: ProjectId;
  /** The person, as found by `FindUsersToAddUseCase`. */
  readonly userId: UserId;
  /** The role they get. */
  readonly role: Role;
  /** Where the request came from, for the audit log. */
  readonly context?: RequestContext;
}

/**
 * Adds somebody who has an account to a project. Only an owner of the project may, and an account whose
 * address has to be verified first counts as missing.
 */
export class AddMemberUseCase {
  /**
   * @param userRepo - Finds the account to add.
   * @param projectMemberRepo - Tells who owns the project, and takes the new member.
   * @param auditLogRepo - Records the new member and every refusal.
   * @param verification - Whether an account with an unverified address may be used.
   * @param logger - Told when a refusal could not be recorded.
   */
  constructor(
    private readonly userRepo: Pick<UserRepository, 'findById'>,
    private readonly projectMemberRepo: ProjectMemberRepository,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly verification: EmailVerificationRequirement,
    private readonly logger?: Logger,
  ) {}

  /**
   * Adds the person.
   *
   * @param input - Who adds whom to which project, in which role.
   * @returns The membership and its user; or `PermissionDeniedError` when the actor is no owner,
   *   `UserNotFoundError` when there is no such account to add, or `ProjectMemberAlreadyExistsError`.
   * @throws {Error} Only on a storage failure.
   */
  async execute(input: AddMemberInput): Promise<Result<{ member: ProjectMember; user: User }, DomainError>> {
    const { actorId, projectId, userId, role, context } = input;
    const owner = await requireGitRole(this.projectMemberRepo, this.auditLogRepo, { actorId, projectId, requiredRole: 'owner', context }, this.logger);
    if (!owner.success) return { success: false, error: new PermissionDeniedError() };

    const user = await this.userRepo.findById(userId);
    if (!user || (this.verification.required && !user.emailVerified)) {
      return { success: false, error: new UserNotFoundError(userId.value) };
    }

    if (await this.projectMemberRepo.findByCompositeKey(projectId, userId)) {
      return { success: false, error: new ProjectMemberAlreadyExistsError(projectId.value, userId.value) };
    }

    const member = new ProjectMember(projectId, userId, role, new Date());
    await this.projectMemberRepo.addMember(member);
    await this.auditLogRepo.save(
      auditEntryOf({ actorId, projectId, action: 'member.invited', resourceType: 'ProjectMember', resourceId: userId.value, context }),
    );
    return { success: true, value: { member, user } };
  }
}
