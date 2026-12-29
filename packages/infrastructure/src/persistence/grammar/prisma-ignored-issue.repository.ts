import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { FileNodeId, IgnoredIssue, IgnoredIssueId, UserId } from '@asciidocollab/domain';
import type { IgnoredIssueContent, IgnoredIssueRepository, ProjectId } from '@asciidocollab/domain';

/** Names the content of an issue in a fixed length, for the unique index. */
function contentKey({ rule, text, before, after }: IgnoredIssueContent): string {
  return createHash('sha256').update(JSON.stringify([rule, text, before, after])).digest('hex');
}

/** Keeps ignored grammar issues in PostgreSQL. */
export class PrismaIgnoredIssueRepository implements IgnoredIssueRepository {
  /** @param prisma - The Prisma client instance. */
  constructor(private readonly prisma: PrismaClient) {}

  /** @inheritdoc */
  async listByUserAndProject(userId: UserId, projectId: ProjectId): Promise<IgnoredIssue[]> {
    const rows = await this.prisma.ignoredIssue.findMany({
      where: { userId: userId.value, fileNode: { projectId: projectId.value } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map(
      ({ id, userId: owner, documentId, rule, text, before, after, createdAt }) =>
        new IgnoredIssue(
          IgnoredIssueId.create(id),
          UserId.create(owner),
          FileNodeId.create(documentId),
          { rule, text, before, after },
          createdAt,
        ),
    );
  }

  /** @inheritdoc */
  async add(issue: IgnoredIssue, projectId: ProjectId, limit: number): Promise<void> {
    const { rule, text, before, after } = issue.content;
    const userId = issue.userId.value;
    await this.prisma.$transaction(async (transaction) => {
      const { count } = await transaction.ignoredIssue.createMany({
        data: {
          id: issue.id.value,
          userId,
          documentId: issue.documentId.value,
          rule,
          text,
          before,
          after,
          contentKey: contentKey(issue.content),
          createdAt: issue.createdAt,
        },
        skipDuplicates: true,
      });
      if (count === 0) return;
      // The new record is counted but never a candidate, also when another has the same time.
      const excess = await transaction.ignoredIssue.findMany({
        where: { userId, fileNode: { projectId: projectId.value }, id: { not: issue.id.value } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: limit - 1,
        select: { id: true },
      });
      if (excess.length === 0) return;
      await transaction.ignoredIssue.deleteMany({ where: { id: { in: excess.map(({ id }) => id) } } });
    });
  }
}
