import type { Logger } from '../../ports/observability/logger';
import type { UserRepository } from '../../ports/user/user.repository';
import { ValidationError } from '../../errors/common/validation-error';
import type { UserId } from '../../value-objects/ids/user-id';
import { Email } from '../../value-objects/identity/email';

/**
 * Finds the accounts that commits belong to, by the address git recorded for each author.
 *
 * Only an account whose address is verified matches: anybody can register with an address that is not theirs, and
 * would otherwise appear as the author of somebody else's commits. An address that is not well formed, which
 * imported history can hold, matches nothing and never fails the read.
 *
 * @param users - Finds an account by its address.
 * @param commits - The commits, or blamed lines, with the address of their author.
 * @param logger - Told about an address that could not be looked up.
 * @returns The user of each address that belongs to one.
 */
export async function matchCommitAuthors(
  users: Pick<UserRepository, 'findByEmail'>,
  commits: ReadonlyArray<{ readonly authorEmail: string }>,
  logger?: Logger,
): Promise<ReadonlyMap<string, UserId>> {
  const matched = new Map<string, UserId>();
  for (const authorEmail of new Set(commits.map((commit) => commit.authorEmail))) {
    try {
      const user = await users.findByEmail(Email.create(authorEmail));
      if (user?.emailVerified) matched.set(authorEmail, user.id);
    } catch (error) {
      // The error of an address that is not well formed quotes it, so only its name is logged.
      logger?.warn('Could not resolve a commit author email to a platform user', {
        error: error instanceof ValidationError ? error.name : error,
      });
    }
  }
  return matched;
}
