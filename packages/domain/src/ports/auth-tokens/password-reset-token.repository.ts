import { PasswordResetToken } from '../../entities/password-reset-token';
import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';

/**
 * Repository interface for managing PasswordResetToken persistence.
 * Handles storage, lookup, and cleanup of password reset tokens.
 */
export interface PasswordResetTokenRepository {
  /**
   * Persists a new password reset token.
   *
   * @param token - The token entity to save.
   * @returns A promise that resolves when the operation completes.
   */
  save(token: PasswordResetToken): Promise<void>;

  /**
   * Finds a valid (unused, non-expired) token by its hash.
   *
   * @param tokenHash - The SHA-256 hash of the raw token.
   * @returns The matching token if found and valid, null otherwise.
   */
  findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null>;

  /**
   * Finds all tokens for a given user.
   *
   * @param userId - The user who owns the tokens.
   * @returns A list of tokens for the user, ordered by creation date descending.
   */
  findByUserId(userId: UserId): Promise<PasswordResetToken[]>;

  /**
   * Stores the new password of the user and ends their other tokens, both or neither.
   *
   * The token may have been deleted since it was read, for example by a password change that ran at the same time.
   * Then nothing is stored. The token itself stays, so that what has to follow a new password can be repeated with
   * the same link when it fails; delete it after that.
   *
   * @param token - The token as this request read it.
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the new password, or with the one they have when a reset is repeated.
   * @returns True when the password was stored; false when the token is gone, or the user was changed in between.
   */
  savePassword(token: PasswordResetToken, loaded: User, updated: User): Promise<boolean>;

  /**
   * Deletes all tokens belonging to the given user. One that is being used at the same moment has either stored its
   * password before this returns, or stores nothing.
   *
   * @param userId - The user whose tokens should be removed.
   * @returns A promise that resolves when the deletion is complete.
   */
  deleteByUserId(userId: UserId): Promise<void>;

  /**
   * Deletes all expired tokens for a given user.
   *
   * @param userId - The user whose expired tokens should be removed.
   * @returns A promise that resolves with the number of deleted tokens.
   */
  deleteExpired(userId: UserId): Promise<number>;
}
