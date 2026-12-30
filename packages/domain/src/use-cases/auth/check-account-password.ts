import type { User } from '../../entities/user';
import type { AuthAttemptTelemetryRepository } from '../../ports/admin/auth-attempt-telemetry.repository';
import type { Logger } from '../../ports/observability/logger';
import type { PasswordHasher } from '../../services/password-hasher';
import type { RequestContext } from '../../types/request-context';
import { recordFailedPasswordEntry } from './record-failed-sign-in';

/** What checking the password of a known account needs. */
export interface PasswordCheckDependencies {
  /** Checks the password. */
  readonly passwordHasher: PasswordHasher;
  /** Where a wrong password is counted, as a failed sign-in is. */
  readonly failedSignIns: AuthAttemptTelemetryRepository;
  /** Sink for a record that failed. */
  readonly logger?: Logger;
}

/** One entry of a password outside the sign-in page. */
export interface PasswordEntry {
  /** What was entered. */
  readonly password: string;
  /** The request origin. */
  readonly context: RequestContext;
  /** When it was entered. */
  readonly now: Date;
  /** Window in which failed entries are counted together, in milliseconds. */
  readonly windowSizeMs: number;
}

/**
 * Checks the password of a known account. A wrong one counts as a failed sign-in. An account without a password
 * refuses every entry.
 *
 * @param user - Whose password was entered.
 * @param dependencies - The check and where a failure is counted.
 * @param entry - What was entered, from where and when.
 * @returns The hash the password was checked against, or null when it is not right.
 */
export async function checkAccountPassword(
  user: User,
  { passwordHasher, failedSignIns, logger }: PasswordCheckDependencies,
  { password, context, now, windowSizeMs }: PasswordEntry,
): Promise<string | null> {
  const { passwordHash } = user;
  if (passwordHash !== null && (await passwordHasher.verify(passwordHash, password))) return passwordHash;
  await recordFailedPasswordEntry(failedSignIns, { identifier: user.email, context, now, windowSizeMs }, logger);
  return null;
}
