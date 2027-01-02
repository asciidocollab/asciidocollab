import { ProjectId } from '../../value-objects/ids/project-id';
import { UserId } from '../../value-objects/ids/user-id';
import { Result } from '../../types/result';

/**
 * Port for telling the live editing side that somebody's access changed. People keep documents open for hours, and
 * what they may do is decided when they open one; this has it decided again.
 */
export interface CollaborativeAccessChecker {
  /**
   * Has the access of everything a person has open decided again. What is no longer allowed ends, and what is allowed
   * goes on. Call it once the change is stored.
   *
   * @param userId - Whose access changed.
   * @param projectId - Where; everywhere when left out, as when sign-ins of the person ended. Only then does what was
   *   opened with a sign-in that is over end too.
   * @returns Success once it is done; or an error when the request could not be delivered (for instance, the
   *   collaboration server is unreachable or did not answer in time).
   */
  checkAccess(userId: UserId, projectId?: ProjectId): Promise<Result<void, Error>>;
}
