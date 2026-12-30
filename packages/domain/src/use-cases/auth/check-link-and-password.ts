import type { User } from '../../entities/user';
import { InvalidPasswordError } from '../../errors/auth/invalid-password';
import { InvalidTokenError } from '../../errors/auth/invalid-token';
import type { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import type { AuthAttemptTelemetryRepository } from '../../ports/admin/auth-attempt-telemetry.repository';
import type { Logger } from '../../ports/observability/logger';
import type { UserRepository } from '../../ports/user/user.repository';
import type { PasswordHasher } from '../../services/password-hasher';
import type { TokenGenerator } from '../../services/token-generator';
import type { RequestContext } from '../../types/request-context';
import type { Result } from '../../types/result';
import type { UserId } from '../../value-objects/ids/user-id';
import { recordFailedPasswordEntry } from './record-failed-sign-in';

/** What a confirmation through a mailed link reads and records, whatever it confirms. */
export interface LinkConfirmationDependencies {
  /** The accounts. */
  readonly users: UserRepository;
  /** Where a confirmation is recorded. */
  readonly auditLog: AuditLogRepository;
  /** Where a wrong password is counted, as a failed sign-in is. */
  readonly failedSignIns: AuthAttemptTelemetryRepository;
  /** Finds the stored form of a link's token. */
  readonly tokenGenerator: TokenGenerator;
  /** Checks the password. */
  readonly passwordHasher: PasswordHasher;
  /** Sink for a record that failed. */
  readonly logger?: Logger;
}

/** One attempt to confirm something through a mailed link. */
export interface LinkConfirmationInput {
  /** The token from the link. */
  readonly token: string;
  /** The password of the account. */
  readonly password: string;
  /** The request origin. */
  readonly context: RequestContext;
  /** Window in which failed attempts are counted together, in milliseconds. */
  readonly windowSizeMs: number;
}

/** The part of a stored link that says whose it is and whether it still works. */
interface StoredLink {
  readonly userId: UserId;
  readonly isValid: boolean;
}

/** A good link, with the account it belongs to as it was when the password was checked. */
export interface CheckedLink<Link> {
  /** The stored link. */
  readonly link: Link;
  /** Its account. */
  readonly user: User;
  /** The hash the password was checked against. */
  readonly passwordHash: string;
}

/**
 * Checks a mailed link together with the password of its account. A link alone proves little: programs that check mail
 * open links, and the mailbox may belong to somebody other than the person who has the account.
 *
 * The link comes first, so only somebody who has a good one learns whether a password is right. A wrong password
 * counts as a failed sign-in and leaves the link as it is.
 *
 * @param findLink - Finds a stored link by the hash of its token.
 * @param dependencies - The accounts, checks and records.
 * @param input - The token and password, and where they came from.
 * @returns The link and its account; an `InvalidTokenError` for a link that is unknown, used or expired; or an
 *   `InvalidPasswordError`.
 */
export async function checkLinkAndPassword<Link extends StoredLink>(
  findLink: (tokenHash: string) => Promise<Link | null>,
  dependencies: LinkConfirmationDependencies,
  input: LinkConfirmationInput,
): Promise<Result<CheckedLink<Link>, InvalidTokenError | InvalidPasswordError>> {
  const { users, failedSignIns, tokenGenerator, passwordHasher, logger } = dependencies;
  const link = await findLink(tokenGenerator.hashToken(input.token));
  const user = link?.isValid ? await users.findById(link.userId) : null;
  if (link === null || user === null) return { success: false, error: unusableLink() };

  const { passwordHash } = user;
  if (passwordHash === null || !(await passwordHasher.verify(passwordHash, input.password))) {
    const { context, windowSizeMs } = input;
    await recordFailedPasswordEntry(failedSignIns, { identifier: user.email, context, now: new Date(), windowSizeMs }, logger);
    return { success: false, error: new InvalidPasswordError('The password is not right') };
  }
  return { success: true, value: { link, user, passwordHash } };
}

/**
 * The one answer for every link that cannot be used, so that it does not say why.
 *
 * @returns The error to answer with.
 */
export function unusableLink(): InvalidTokenError {
  return new InvalidTokenError('This confirmation link is invalid or has expired');
}
