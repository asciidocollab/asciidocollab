import { Uuid, validateUuid } from './uuid';

/**
 * Unique identifier for an IgnoredIssue record.
 */
export class IgnoredIssueId extends Uuid {
  private constructor(value: string) {
    super(value);
  }

  /**
   * Creates a new IgnoredIssueId after validating the UUID format.
   *
   * @param value - A UUID v4 string.
   * @returns A new IgnoredIssueId instance.
   * @throws {ValidationError} If the value is not a valid UUID v4.
   */
  static create(value: string): IgnoredIssueId {
    validateUuid(value, 'IgnoredIssueId');
    return new IgnoredIssueId(value);
  }
}
