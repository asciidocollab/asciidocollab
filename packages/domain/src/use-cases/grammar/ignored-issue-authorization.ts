import type { ProjectId } from '../../value-objects/ids/project-id';
import type { UserId } from '../../value-objects/ids/user-id';
import type { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import { PermissionDeniedError } from '../../errors/common/permission-denied';

/** The resource type recorded when access to ignored issues is denied. */
export const IGNORED_ISSUE_RESOURCE_TYPE = 'IgnoredIssue';

/**
 * Checks that a user may keep ignored issues in a project. Any member may, a viewer included: they are
 * the user's own and change nothing for anyone else.
 *
 * @param projectMemberRepo - Membership lookup.
 * @param projectId - The project the files belong to.
 * @param actorId - The acting user.
 * @returns A {@link PermissionDeniedError} when the user is not a member, else null.
 */
export async function requireIgnoredIssueMember(
  projectMemberRepo: ProjectMemberRepository,
  projectId: ProjectId,
  actorId: UserId,
): Promise<PermissionDeniedError | null> {
  const membership = await projectMemberRepo.findByCompositeKey(projectId, actorId);
  return membership
    ? null
    : new PermissionDeniedError('Permission denied', IGNORED_ISSUE_RESOURCE_TYPE, projectId.value, 'not_a_member');
}
