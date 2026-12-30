import { EmailChangeToken } from '../../entities/email-change-token';
import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';

/** Persistence contract for EmailChangeToken entities. */
export interface EmailChangeTokenRepository {
  /**
   * Persists a new or updated token.
   *
   * @param token - The token to save.
   * @returns A promise that resolves when the save is complete.
   */
  save(token: EmailChangeToken): Promise<void>;
  /**
   * Returns the token matching the given hash, or null if not found.
   *
   * @param tokenHash - SHA-256 hash of the raw token.
   * @returns The matching token or null.
   */
  findByTokenHash(tokenHash: string): Promise<EmailChangeToken | null>;
  /**
   * Returns the active (unused, non-expired) token for a user, or null.
   *
   * @param userId - ID of the user to look up.
   * @returns The active token or null.
   */
  findActiveByUserId(userId: UserId): Promise<EmailChangeToken | null>;
  /**
   * Uses the token up, stores the address it confirms and ends the password-reset links of the user, which were sent
   * to the old address. All of it happens, or nothing.
   *
   * The token may have been deleted or used since it was read, for example by a password reset that ran at the
   * same time. Then nothing is stored, and neither when the password of the user is no longer the one that was read,
   * because knowing it is what allows the change. A deletion that comes later waits for this to finish.
   *
   * @param token - The token as this request read it.
   * @param usedAt - When it was used.
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the new address.
   * @returns True when the address was stored; false when the token is gone or used, or the user was changed in between.
   * @throws {DuplicateEmailError} When another account has the address by now; the token stays unused.
   */
  confirm(token: EmailChangeToken, usedAt: Date, loaded: User, updated: User): Promise<boolean>;
  /**
   * Deletes all tokens belonging to the given user.
   *
   * @param userId - ID of the user whose tokens to remove.
   * @returns A promise that resolves when the deletion is complete.
   */
  deleteByUserId(userId: UserId): Promise<void>;
}
