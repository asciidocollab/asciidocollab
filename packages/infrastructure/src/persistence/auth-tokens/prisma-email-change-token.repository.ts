import { Prisma, PrismaClient } from '@prisma/client';
import {
  DuplicateEmailError,
  EmailChangeToken,
  EmailChangeTokenId,
  User,
  UserId,
  EmailChangeTokenRepository,
} from '@asciidocollab/domain';
import { PrismaUserRepository } from '../user/prisma-user.repository';

/** Prisma-backed implementation of EmailChangeTokenRepository. */
export class PrismaEmailChangeTokenRepository implements EmailChangeTokenRepository {
  /** Creates the repository with the given Prisma client. */
  constructor(private readonly prisma: PrismaClient) {}

  /** Upserts the token by ID. */
  async save(token: EmailChangeToken): Promise<void> {
    const data = toPersistence(token);
    await this.prisma.emailChangeToken.upsert({
      where: { id: token.id.value },
      create: data,
      update: data,
    });
  }

  /** Returns the token matching the given hash, or null. */
  async findByTokenHash(tokenHash: string): Promise<EmailChangeToken | null> {
    const record = await this.prisma.emailChangeToken.findFirst({
      where: { tokenHash },
    });
    return record ? toDomain(record) : null;
  }

  /** Returns the active (unused, non-expired) token for a user, or null. */
  async findActiveByUserId(userId: UserId): Promise<EmailChangeToken | null> {
    const record = await this.prisma.emailChangeToken.findFirst({
      where: {
        userId: userId.value,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    return record ? toDomain(record) : null;
  }

  /**
   * Uses the token up, stores the address and ends the reset links in one transaction. Using it up comes first and locks its row, so
   * a deletion at the same time either finds the address stored or makes this store nothing.
   *
   * @param token - The token as this request read it.
   * @param usedAt - When it was used.
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the new address.
   * @returns True when the address was stored, false when nothing was.
   * @throws {DuplicateEmailError} When somebody else has the address by now; nothing is stored then.
   */
  async confirm(token: EmailChangeToken, usedAt: Date, loaded: User, updated: User): Promise<boolean> {
    const stored = this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.emailChangeToken.updateMany({ where: { id: token.id.value, usedAt: null }, data: { usedAt } });
      if (claimed.count === 0) return false;
      if (await new PrismaUserRepository(transaction).saveChanges(loaded, updated, { samePassword: true })) {
        // After the user, whose row is locked by then, so that a link stored just before is among them.
        await transaction.passwordResetToken.deleteMany({ where: { userId: loaded.id.value } });
        return true;
      }
      await transaction.emailChangeToken.updateMany({ where: { id: token.id.value }, data: { usedAt: null } });
      return false;
    });
    return stored.catch((error: unknown) => {
      // The address is the only unique value this writes.
      const taken = error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
      throw taken ? new DuplicateEmailError(updated.email.value) : error;
    });
  }

  /** Deletes all tokens for the given user. */
  async deleteByUserId(userId: UserId): Promise<void> {
    await this.prisma.emailChangeToken.deleteMany({
      where: { userId: userId.value },
    });
  }
}

function toDomain(record: {
  id: string;
  userId: string;
  tokenHash: string;
  pendingEmail: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}): EmailChangeToken {
  return new EmailChangeToken(
    EmailChangeTokenId.create(record.id),
    UserId.create(record.userId),
    record.tokenHash,
    record.pendingEmail,
    record.expiresAt,
    record.usedAt,
    record.createdAt,
  );
}

function toPersistence(token: EmailChangeToken) {
  return {
    id: token.id.value,
    userId: token.userId.value,
    tokenHash: token.tokenHash,
    pendingEmail: token.pendingEmail,
    expiresAt: token.expiresAt,
    usedAt: token.usedAt,
    createdAt: token.createdAt,
  };
}
