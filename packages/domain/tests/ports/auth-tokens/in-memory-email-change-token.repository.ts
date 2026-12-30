import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { EmailChangeTokenRepository } from '../../../src/ports/auth-tokens/email-change-token.repository';
import { PasswordResetTokenRepository } from '../../../src/ports/auth-tokens/password-reset-token.repository';
import { UserRepository } from '../../../src/ports/user/user.repository';

/** In-memory implementation of EmailChangeTokenRepository for use in unit tests. */
export class InMemoryEmailChangeTokenRepository implements EmailChangeTokenRepository {
  private readonly storage = new Map<string, EmailChangeToken>();

  /**
   * @param users - Where a confirmed address is stored.
   * @param passwordResets - The reset links that end with the old address.
   */
  constructor(
    private readonly users: Pick<UserRepository, 'saveChanges'>,
    private readonly passwordResets?: Pick<PasswordResetTokenRepository, 'deleteByUserId'>,
  ) {}

  /** Saves or replaces a token by its ID. */
  async save(token: EmailChangeToken): Promise<void> {
    this.storage.set(token.id.value, token);
  }

  /** Returns the token whose tokenHash matches, or null. */
  async findByTokenHash(tokenHash: string): Promise<EmailChangeToken | null> {
    for (const token of this.storage.values()) {
      if (token.tokenHash === tokenHash) {
        return token;
      }
    }
    return null;
  }

  /** Returns the first active (unused, non-expired) token for the user, or null. */
  async findActiveByUserId(userId: UserId): Promise<EmailChangeToken | null> {
    for (const token of this.storage.values()) {
      if (token.userId.value === userId.value && token.isValid) {
        return token;
      }
    }
    return null;
  }

  /** Uses the token up, stores the address and ends the reset links, or does none of it. */
  async confirm(token: EmailChangeToken, usedAt: Date, loaded: User, updated: User): Promise<boolean> {
    const current = this.storage.get(token.id.value);
    if (!current || current.isUsed) return false;
    this.storage.set(
      current.id.value,
      new EmailChangeToken(
        current.id,
        current.userId,
        current.tokenHash,
        current.pendingEmail,
        current.expiresAt,
        usedAt,
        current.createdAt,
      ),
    );
    if (await this.users.saveChanges(loaded, updated, { samePassword: true })) {
      await this.passwordResets?.deleteByUserId(loaded.id);
      return true;
    }
    this.storage.set(current.id.value, current);
    return false;
  }

  /** Deletes all tokens for the given user. */
  async deleteByUserId(userId: UserId): Promise<void> {
    for (const [id, token] of this.storage.entries()) {
      if (token.userId.value === userId.value) {
        this.storage.delete(id);
      }
    }
  }
}
