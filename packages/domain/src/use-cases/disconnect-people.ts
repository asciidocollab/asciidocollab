import { ProjectId } from '../value-objects/ids/project-id';
import { Logger } from '../ports/observability/logger';
import { Result } from '../types/result';

/**
 * Has people disconnected from what was just deleted. Best-effort: a collaboration server that is down
 * must not fail the deletion, and one that is slow must not hold up a person who waits for it. Nothing anyone still types can come back, because
 * the documents no longer exist.
 *
 * @param from - What they are disconnected from, for the log.
 * @param projectId - The project it is or was in.
 * @param disconnect - Asks the collaboration server.
 * @param logger - Told of a failure, when there is one to tell.
 * @returns Once they are disconnected, or the failure is logged.
 * @throws {Error} Never.
 */
export async function disconnectPeople(
  from: 'the deleted project' | 'deleted files',
  projectId: ProjectId,
  disconnect: () => Promise<Result<void, Error>>,
  logger?: Logger,
): Promise<void> {
  const report = (failure: unknown) =>
    logger?.warn(`Could not disconnect people from ${from}`, {
      projectId: projectId.value,
      error: failure instanceof Error ? failure.message : 'unknown',
    });
  try {
    const disconnected = await disconnect();
    if (!disconnected.success) report(disconnected.error);
  } catch (error) {
    report(error);
  }
}
