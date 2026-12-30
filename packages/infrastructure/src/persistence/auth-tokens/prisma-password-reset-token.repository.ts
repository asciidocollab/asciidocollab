import { Prisma, PrismaClient } from '@prisma/client';
import {
  PasswordResetToken,
  PasswordResetTokenId,
  User,
  UserId,
  PasswordResetTokenRepository,
} from '@asciidocollab/domain';
import { PrismaUserRepository } from '../user/prisma-user.repository';

/**
 * Prisma-backed implementation of the `PasswordResetTokenRepository` interface.
 * Maps between domain `PasswordResetToken` entities and the `PasswordResetToken` database table.
 */
export class PrismaPasswordResetTokenRepository implements PasswordResetTokenRepository {
  /**
   * @param prisma - The Prisma client used for database operations.
   */
  constructor(
    private readonly prisma: PrismaClient,
  ) {}

  /**
   * @param token - The token entity to persist.
   */
  async save(token: PasswordResetToken): Promise<void> {
    const data = toPersistence(token);
    await this.prisma.passwordResetToken.upsert({
      where: { id: token.id.value },
      create: data,
      update: data,
    });
  }

  /**
   * @param tokenHash - The SHA-256 hash of the raw token.
   * @returns The matching token if found and valid, null otherwise.
   */
  async findByTokenHash(tokenHash: string): Promise<PasswordResetToken | null> {
    const record = await this.prisma.passwordResetToken.findFirst({
      where: {
        tokenHash,
        usedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    return record ? toDomain(record) : null;
  }

  /**
   * @param userId - The user who owns the tokens.
   * @returns A list of tokens for the user, ordered by creation date descending.
   */
  async findByUserId(userId: UserId): Promise<PasswordResetToken[]> {
    const records = await this.prisma.passwordResetToken.findMany({
      where: { userId: userId.value },
      orderBy: { createdAt: 'desc' },
    });
    return records.map(toDomain);
  }

  /**
   * Stores the password and ends the other links in one transaction. The row of the user is locked first, as in
   * {@link deleteByUserId}, so that of two uses or endings at the same moment the second one sees what the first did.
   *
   * @param token - The token as this request read it.
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the new password, or with the one they have when a reset is repeated.
   * @returns True when the password was stored, false when nothing was.
   */
  async savePassword(token: PasswordResetToken, loaded: User, updated: User): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await lockUser(transaction, token.userId);
      if ((await transaction.passwordResetToken.count({ where: { id: token.id.value, usedAt: null } })) === 0) return false;
      if (!(await new PrismaUserRepository(transaction).saveChanges(loaded, updated, { samePassword: true }))) return false;
      await transaction.passwordResetToken.deleteMany({ where: { userId: token.userId.value, id: { not: token.id.value } } });
      return true;
    });
  }

  /**
   * Deletes all tokens of the given user, after waiting for one that is being used.
   *
   * @param userId - The user whose tokens should be removed.
   */
  async deleteByUserId(userId: UserId): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      await lockUser(transaction, userId);
      await transaction.passwordResetToken.deleteMany({ where: { userId: userId.value } });
    });
  }

  /**
   * @param userId - The user whose expired tokens should be removed.
   * @returns The number of deleted tokens.
   */
  async deleteExpired(userId: UserId): Promise<number> {
    const result = await this.prisma.passwordResetToken.deleteMany({
      where: {
        userId: userId.value,
        expiresAt: { lt: new Date() },
      },
    });
    return result.count;
  }
}

/** Holds the row of a user until the transaction ends. */
async function lockUser(transaction: Prisma.TransactionClient, userId: UserId): Promise<void> {
  await transaction.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${userId.value}::uuid FOR UPDATE`;
}

function toDomain(record: {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
}): PasswordResetToken {
  return new PasswordResetToken(
    PasswordResetTokenId.create(record.id),
    UserId.create(record.userId),
    record.tokenHash,
    record.expiresAt,
    record.usedAt,
    record.createdAt,
  );
}

function toPersistence(token: PasswordResetToken): {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: Date;
  usedAt: Date | null;
  createdAt: Date;
} {
  return {
    id: token.id.value,
    userId: token.userId.value,
    tokenHash: token.tokenHash,
    expiresAt: token.expiresAt,
    usedAt: token.usedAt,
    createdAt: token.createdAt,
  };
}
