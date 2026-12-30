import type { IgnoredIssueId } from '../value-objects/ids/ignored-issue-id';
import type { UserId } from '../value-objects/ids/user-id';
import type { FileNodeId } from '../value-objects/ids/file-node-id';
import { ValidationError } from '../errors/common/validation-error';

/** Most characters in the rule name of an ignored issue. */
export const IGNORED_ISSUE_RULE_MAX_LEN = 100;

/** Most characters in the flagged words of an ignored issue. */
export const IGNORED_ISSUE_TEXT_MAX_LEN = 2000;

/** Most characters in the context on each side of an ignored issue. */
export const IGNORED_ISSUE_CONTEXT_MAX_LEN = 100;

/** What identifies an ignored issue within a file, in words a person can read. */
export interface IgnoredIssueContent {
  /** The name of the grammar rule that reported the issue. */
  readonly rule: string;
  /** The flagged words; empty when the issue is about white space. */
  readonly text: string;
  /** The words right before the flagged ones. */
  readonly before: string;
  /** The words right after the flagged ones. */
  readonly after: string;
}

/**
 * One grammar issue that one user chose not to see in one document.
 *
 * It is private to that user, and never changes: an edit to the passage makes it match nothing.
 *
 * @invariant The rule is not empty, and no field is longer than its limit.
 */
export class IgnoredIssue {
  /**
   * @param id - Unique identifier for this record.
   * @param userId - The owner; the record is never shown to anyone else.
   * @param documentId - The file the issue was ignored in.
   * @param content - What identifies the issue in that file.
   * @param createdAt - When it was ignored; defaults to now.
   * @throws {ValidationError} When the content breaks an invariant.
   */
  constructor(
    public readonly id: IgnoredIssueId,
    public readonly userId: UserId,
    public readonly documentId: FileNodeId,
    public readonly content: IgnoredIssueContent,
    public readonly createdAt: Date = new Date(),
  ) {
    if (content.rule.length === 0) throw new ValidationError('An ignored issue must name its rule.');
    if (
      content.rule.length > IGNORED_ISSUE_RULE_MAX_LEN ||
      content.text.length > IGNORED_ISSUE_TEXT_MAX_LEN ||
      content.before.length > IGNORED_ISSUE_CONTEXT_MAX_LEN ||
      content.after.length > IGNORED_ISSUE_CONTEXT_MAX_LEN
    ) {
      throw new ValidationError('An ignored issue holds more text than allowed.');
    }
  }
}
