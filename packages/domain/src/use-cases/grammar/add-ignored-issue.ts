import { randomUUID } from 'node:crypto';
import { IgnoredIssue, type IgnoredIssueContent } from '../../entities/ignored-issue';
import type { IgnoredIssueRepository } from '../../ports/grammar/ignored-issue.repository';
import type { FileNodeRepository } from '../../ports/file-tree/file-node.repository';
import type { ProjectMemberRepository } from '../../ports/project/project-member.repository';
import type { UserId } from '../../value-objects/ids/user-id';
import type { FileNodeId } from '../../value-objects/ids/file-node-id';
import { IgnoredIssueId } from '../../value-objects/ids/ignored-issue-id';
import type { Result } from '../../types/result';
import type { DomainError } from '../../errors/domain-error';
import { PermissionDeniedError } from '../../errors/common/permission-denied';
import { IGNORED_ISSUE_RESOURCE_TYPE, requireIgnoredIssueMember } from './ignored-issue-authorization';

/** How many ignored issues a user keeps in one project; ignoring another drops the oldest. */
export const MAX_IGNORED_ISSUES_PER_PROJECT = 5000;

/**
 * Hides one grammar issue in one document from the caller, and from nobody else. Ignoring the same issue
 * again changes nothing. Not audited: it is the caller's own view, not shared content.
 */
export class AddIgnoredIssueUseCase {
  /**
   * @param repo - Where ignored issues are stored.
   * @param fileNodeRepo - Finds the project of the document.
   * @param projectMemberRepo - Membership lookup.
   */
  constructor(
    private readonly repo: IgnoredIssueRepository,
    private readonly fileNodeRepo: FileNodeRepository,
    private readonly projectMemberRepo: ProjectMemberRepository,
  ) {}

  /**
   * Executes the use case.
   *
   * @param actorId - The user ignoring the issue.
   * @param documentId - The file it was found in.
   * @param content - What identifies the issue.
   * @returns Success, or a permission error when the document is unknown or the caller is not a member.
   * @throws {ValidationError} When the content breaks a limit, which the API refuses first.
   */
  async execute(
    actorId: UserId,
    documentId: FileNodeId,
    content: IgnoredIssueContent,
  ): Promise<Result<void, DomainError>> {
    const document = await this.fileNodeRepo.findById(documentId);
    if (!document) {
      const error = new PermissionDeniedError(
        'Permission denied',
        IGNORED_ISSUE_RESOURCE_TYPE,
        documentId.value,
        'unknown_document',
      );
      return { success: false, error };
    }
    const denied = await requireIgnoredIssueMember(this.projectMemberRepo, document.projectId, actorId);
    if (denied) return { success: false, error: denied };

    const issue = new IgnoredIssue(IgnoredIssueId.create(randomUUID()), actorId, documentId, content);
    await this.repo.add(issue, document.projectId, MAX_IGNORED_ISSUES_PER_PROJECT);
    return { success: true, value: undefined };
  }
}
