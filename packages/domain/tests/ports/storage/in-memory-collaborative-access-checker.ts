import type { CollaborativeAccessChecker } from '../../../src/ports/storage/collaborative-access-checker';
import type { ProjectId } from '../../../src/value-objects/ids/project-id';
import type { UserId } from '../../../src/value-objects/ids/user-id';
import type { Result } from '../../../src/types/result';

/** In-memory {@link CollaborativeAccessChecker} that records whose access was to be checked and answers as it is told. */
export class InMemoryCollaborativeAccessChecker implements CollaborativeAccessChecker {
  /** Each call in order: the person, and the project when one was named. */
  readonly checked: { userId: string; projectId?: string }[] = [];

  /** @param answer - Gives each call's outcome, so a test can refuse, throw or look at what is stored by then. */
  constructor(private readonly answer: () => Promise<Result<void, Error>> = async () => ({ success: true, value: undefined })) {}

  async checkAccess(userId: UserId, projectId?: ProjectId): Promise<Result<void, Error>> {
    this.checked.push({ userId: userId.value, ...(projectId && { projectId: projectId.value }) });
    return this.answer();
  }
}
