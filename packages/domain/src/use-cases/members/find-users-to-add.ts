import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';
import { ProjectId } from '../../value-objects/ids/project-id';
import { Email } from '../../value-objects/identity/email';
import { USER_SEARCH_MAX_RESULTS, UserRepository } from '../../ports/user/user.repository';
import { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { Logger } from '../../ports/observability/logger';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import type { EmailVerificationRequirement } from '../../services/agent-owner-verification';
import { RequestContext } from '../../types/request-context';
import { Result } from '../../types/result';
import { requireGitRole } from '../git/git-role-guard';

/** Who looks for whom, and for which project. */
export interface FindUsersToAddInput {
  /** The owner who searches. */
  readonly actorId: UserId;
  /** The project somebody is to be added to. */
  readonly projectId: ProjectId;
  /** Part of a name, or a whole address. */
  readonly text: string;
  /** Where the request came from, for the record of a refusal. */
  readonly context?: RequestContext;
}

/**
 * Reads what was typed as an address.
 *
 * @param text - What was typed.
 * @returns The address, or null when it is not a whole one.
 */
function wholeAddress(text: string): Email | null {
  try {
    return Email.create(text);
  } catch {
    return null;
  }
}

/**
 * Finds accounts an owner can add to their project. A name matches by any part of it, an address only as a
 * whole. Members of the project, and accounts whose address has to be verified first, are left out.
 */
export class FindUsersToAddUseCase {
  /**
   * @param userRepo - The accounts.
   * @param projectMemberRepo - Tells who owns the project and who is in it.
   * @param auditLogRepo - Records every refusal.
   * @param verification - Whether an account with an unverified address may be used.
   * @param logger - Told when a refusal could not be recorded.
   */
  constructor(
    private readonly userRepo: Pick<UserRepository, 'findByEmail' | 'searchByName'>,
    private readonly projectMemberRepo: ProjectMemberRepository,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly verification: EmailVerificationRequirement,
    private readonly logger?: Logger,
  ) {}

  /**
   * Finds the accounts.
   *
   * @param input - Who looks for whom, and for which project.
   * @returns At most {@link USER_SEARCH_MAX_RESULTS} accounts, the one with the typed address first; or
   *   `PermissionDeniedError` when the actor is no owner of the project.
   * @throws {Error} Only on a storage failure.
   */
  async execute({ actorId, projectId, text, context }: FindUsersToAddInput): Promise<Result<User[], PermissionDeniedError>> {
    const owner = await requireGitRole(this.projectMemberRepo, this.auditLogRepo, { actorId, projectId, requiredRole: 'owner', context }, this.logger);
    if (!owner.success) return { success: false, error: new PermissionDeniedError() };

    const addressed = await this.withAddress(projectId, text);
    const named = await this.userRepo.searchByName(text, { notInProject: projectId, verifiedOnly: this.verification.required });
    const others = named.filter((user) => !addressed.some((found) => found.id.equals(user.id)));
    return { success: true, value: [...addressed, ...others].slice(0, USER_SEARCH_MAX_RESULTS) };
  }

  /** Finds the account with the typed address, when it can be added. */
  private async withAddress(projectId: ProjectId, text: string): Promise<User[]> {
    const address = wholeAddress(text);
    const user = address === null ? null : await this.userRepo.findByEmail(address);
    if (user === null || (this.verification.required && !user.emailVerified)) return [];
    const membership = await this.projectMemberRepo.findByCompositeKey(projectId, user.id);
    return membership === null ? [user] : [];
  }
}
