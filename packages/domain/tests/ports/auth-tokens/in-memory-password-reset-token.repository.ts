import { PasswordResetToken } from '../../../src/entities/password-reset-token';
import { User } from '../../../src/entities/user';
import { UserRepository } from '../../../src/ports/user/user.repository';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { PasswordResetTokenRepository } from '../../../src/ports/auth-tokens/password-reset-token.repository';

/**
 * In-memory implementation of PasswordResetTokenRepository for testing.
 */
export class InMemoryPasswordResetTokenRepository implements PasswordResetTokenRepository {
  private readonly storage = new Map<string, PasswordResetToken>();

  /**
   * @param users - Where a new password is stored.
   */
  constructor(private readonly users: Pick<UserRepository, 'saveChanges'>) {}

  /**
   * @param token - The token entity to save.
   */
  async save(token: PasswordResetToken): Promise<void> {
    this.storage.set(token.id.value, token);
  }

  /**
   * @param tokenHash - The SHA-256 hash of the raw token.
   * @returns The matching token if found and valid, null otherwise.
   */
  async findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null> {
    for (const token of this.storage.values()) {
      if (token.tokenHash === tokenHash && token.isValid) {
        return token;
      }
    }
    return null;
  }

  /**
   * @param userId - The user who owns the tokens.
   * @returns A list of tokens for the user, ordered by creation date descending.
   */
  async findByUserId(userId: UserId): Promise<PasswordResetToken[]> {
    return [...this.storage.values()]
      .filter((t) => t.userId.value === userId.value)
      .toSorted((a: PasswordResetToken, b: PasswordResetToken) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  /** Stores the password and ends the other links, or does neither. */
  async savePassword(token: PasswordResetToken, loaded: User, updated: User): Promise<boolean> {
    const current = this.storage.get(token.id.value);
    if (!current || current.isUsed || !(await this.users.saveChanges(loaded, updated, { samePassword: true }))) return false;
    for (const [id, other] of this.storage.entries()) {
      if (other.userId.equals(token.userId) && !other.id.equals(token.id)) this.storage.delete(id);
    }
    return true;
  }

  /** Deletes all tokens of the given user. */
  async deleteByUserId(userId: UserId): Promise<void> {
    for (const [id, token] of this.storage.entries()) {
      if (token.userId.equals(userId)) this.storage.delete(id);
    }
  }

  /**
   * @param userId - The user whose expired tokens should be removed.
   * @returns The number of deleted tokens.
   */
  async deleteExpired(userId: UserId): Promise<number> {
    let count = 0;
    for (const [id, token] of this.storage.entries()) {
      if (token.userId.value === userId.value && token.isExpired) {
        this.storage.delete(id);
        count++;
      }
    }
    return count;
  }
}
