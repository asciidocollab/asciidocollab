import type { CollaborativeAccessChecker } from '../ports/storage/collaborative-access-checker';
import type { Logger } from '../ports/observability/logger';
import type { ProjectId } from '../value-objects/ids/project-id';
import type { UserId } from '../value-objects/ids/user-id';

/**
 * Has what a person holds open decided again, after their access changed. Best-effort: a collaboration server that is
 * down must not fail the change, which is stored by now, and one that is slow must not hold up whoever made it. The
 * collaboration server asks by itself about everything that is open from time to time, so a message that gets lost
 * delays this, and does not prevent it.
 *
 * @param checker - Reaches the collaboration server.
 * @param change - Whose access changed, and in which project; in all of them when none is named.
 * @param logger - Told of a failure, when there is one to tell.
 * @returns Once it is decided, or the failure is logged.
 * @throws {Error} Never.
 */
export async function recheckOpenAccess(
  checker: CollaborativeAccessChecker,
  { userId, projectId }: { readonly userId: UserId; readonly projectId?: ProjectId },
  logger?: Logger,
): Promise<void> {
  const report = (failure: unknown) =>
    logger?.warn('Could not have the access to open documents checked again; that happens with the next regular check', {
      userId: userId.value,
      ...(projectId && { projectId: projectId.value }),
      error: failure instanceof Error ? failure.message : 'unknown',
    });
  try {
    const checked = await checker.checkAccess(userId, projectId);
    if (!checked.success) report(checked.error);
  } catch (error) {
    report(error);
  }
}
