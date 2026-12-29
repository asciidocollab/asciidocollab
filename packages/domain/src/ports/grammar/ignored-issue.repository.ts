import type { IgnoredIssue } from '../../entities/ignored-issue';
import type { UserId } from '../../value-objects/ids/user-id';
import type { ProjectId } from '../../value-objects/ids/project-id';

/** Stores the grammar issues each user ignored. */
export interface IgnoredIssueRepository {
  /**
   * Lists what a user ignored in the files of a project.
   *
   * @param userId - The owning user.
   * @param projectId - The project whose files to look in.
   * @returns The user's records, oldest first.
   */
  listByUserAndProject(userId: UserId, projectId: ProjectId): Promise<IgnoredIssue[]>;
  /**
   * Saves an ignored issue. When the user already ignored the same content in the same file, the first
   * record stays and nothing is added.
   *
   * @param issue - The record to save.
   * @param projectId - The project its file belongs to.
   * @param limit - How many records the user may have in the project; the oldest beyond it are removed.
   * @returns A promise that resolves when the write is complete.
   */
  add(issue: IgnoredIssue, projectId: ProjectId, limit: number): Promise<void>;
}
