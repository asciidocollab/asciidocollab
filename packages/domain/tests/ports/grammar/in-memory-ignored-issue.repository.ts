import { IgnoredIssue } from '../../../src/entities/ignored-issue';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { IgnoredIssueRepository } from '../../../src/ports/grammar/ignored-issue.repository';

/** In-memory implementation of IgnoredIssueRepository for use in tests. */
export class InMemoryIgnoredIssueRepository implements IgnoredIssueRepository {
  /** Records in the order they were saved, each with the project of its file. */
  private readonly storage = new Map<string, { issue: IgnoredIssue; projectId: ProjectId }>();

  /** The user's records in the project, oldest first. */
  async listByUserAndProject(userId: UserId, projectId: ProjectId): Promise<IgnoredIssue[]> {
    return [...this.storage.values()]
      .filter((entry) => entry.issue.userId.equals(userId) && entry.projectId.equals(projectId))
      .map((entry) => entry.issue);
  }

  /** Saves the record unless the same content is there, then drops the oldest beyond the limit. */
  async add(issue: IgnoredIssue, projectId: ProjectId, limit: number): Promise<void> {
    const own = await this.listByUserAndProject(issue.userId, projectId);
    const { rule, text, before, after } = issue.content;
    const exists = own.some(
      ({ documentId, content }) =>
        documentId.equals(issue.documentId) &&
        content.rule === rule &&
        content.text === text &&
        content.before === before &&
        content.after === after,
    );
    if (exists) return;
    this.storage.set(issue.id.value, { issue, projectId });
    for (const oldest of [...own, issue].slice(0, -limit)) this.storage.delete(oldest.id.value);
  }
}
