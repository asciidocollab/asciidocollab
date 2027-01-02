import { PrismaClient } from '@prisma/client';
import { UserId, SessionRepository } from '@asciidocollab/domain';

/** Prisma-backed implementation of the `SessionRepository` interface. */
export class PrismaSessionRepository implements SessionRepository {
  /**
   * @param prisma - The Prisma client instance.
   * @param onEnded - Told once the sessions of somebody were ended, for what they still have open.
   */
  constructor(
    private readonly prisma: PrismaClient,
    private readonly onEnded: (userId: UserId) => void = () => {},
  ) {}

  /** Deletes the session records belonging to the given user, except the one to keep, if any. */
  async deleteByUserId(userId: UserId, exceptSessionId?: string): Promise<void> {
    await this.prisma.session.deleteMany({
      where: { userId: userId.value, ...(exceptSessionId !== undefined && { sid: { not: exceptSessionId } }) },
    });
    this.onEnded(userId);
  }
}
