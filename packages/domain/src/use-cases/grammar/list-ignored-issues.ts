import type { IgnoredIssue } from '../../entities/ignored-issue';
import type { IgnoredIssueRepository } from '../../ports/grammar/ignored-issue.repository';
import type { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import type { UserId } from '../../value-objects/ids/user-id';
import type { ProjectId } from '../../value-objects/ids/project-id';
import type { Result } from '../../types/result';
import type { DomainError } from '../../errors/domain-error';
import { requireIgnoredIssueMember } from './ignored-issue-authorization';

/**
 * Lists the grammar issues the caller ignored in a project. It covers every file, because checking a
 * document also checks the files it includes.
 */
export class ListIgnoredIssuesUseCase {
  /**
   * @param repo - Where ignored issues are stored.
   * @param projectMemberRepo - Membership lookup.
   */
  constructor(
    private readonly repo: IgnoredIssueRepository,
    private readonly projectMemberRepo: ProjectMemberRepository,
  ) {}

  /**
   * Executes the use case.
   *
   * @param actorId - The user reading their own records.
   * @param projectId - The project whose files to look in.
   * @returns The caller's records, or a permission error.
   */
  async execute(actorId: UserId, projectId: ProjectId): Promise<Result<IgnoredIssue[], DomainError>> {
    const denied = await requireIgnoredIssueMember(this.projectMemberRepo, projectId, actorId);
    if (denied) return { success: false, error: denied };
    return { success: true, value: await this.repo.listByUserAndProject(actorId, projectId) };
  }
}
