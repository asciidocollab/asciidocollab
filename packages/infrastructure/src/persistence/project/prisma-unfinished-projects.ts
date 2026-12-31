import type { Prisma, PrismaClient } from '@prisma/client';
import { ACTIVE_GIT_OPERATION_STATES, ProjectId } from '@asciidocollab/domain';
import type { UnfinishedProjects } from '@asciidocollab/domain';

/** A project nobody got, on which no git operation waits or runs. */
const GIVEN_UP: Prisma.ProjectWhereInput = {
  members: { none: {} },
  gitOperations: { none: { state: { in: [...ACTIVE_GIT_OPERATION_STATES] } } },
};

/** A project whose import ended and did not succeed. */
const IMPORT_FAILED: Prisma.ProjectWhereInput = {
  AND: [
    { gitOperations: { some: { kind: 'IMPORT', state: { in: ['FAILED', 'ABORTED'] } } } },
    { gitOperations: { none: { kind: 'IMPORT', state: 'SUCCEEDED' } } },
  ],
};

/**
 * Describes the projects that were given up by a moment.
 *
 * @param before - That moment.
 * @returns The condition.
 */
function abandoned(before: Date): Prisma.ProjectWhereInput {
  return {
    AND: [
      GIVEN_UP,
      { createdAt: { lte: before }, updatedAt: { lte: before } },
      { gitOperations: { none: { OR: [{ createdAt: { gt: before } }, { finishedAt: { gt: before } }] } } },
      { fileNodes: { none: { updatedAt: { gt: before } } } },
      { OR: [{ gitProjectLock: { is: null } }, { gitProjectLock: { is: { expiresAt: { lte: before } } } }] },
      {
        OR: [
          { fileNodes: { none: {} } },
          // The link is written as synced before the project gets its owner, so this import never got that far.
          { ...IMPORT_FAILED, gitRepository: { is: { lastSyncAt: null } } },
        ],
      },
    ],
  };
}

/** PostgreSQL adapter of {@link UnfinishedProjects}. */
export class PrismaUnfinishedProjects implements UnfinishedProjects {
  /**
   * @param prisma - The Prisma client used for database operations.
   */
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Deletes the access tokens of imports that ended without a project; {@link UnfinishedProjects.dropCredentials}
   * says which.
   *
   * @param projectId - The one project to look at; every project when left out.
   * @returns How many tokens were deleted.
   * @throws {Error} Only on a storage failure.
   */
  async dropCredentials(projectId?: ProjectId): Promise<number> {
    const { count } = await this.prisma.gitCredential.deleteMany({
      where: { ...(projectId === undefined ? {} : { projectId: projectId.value }), project: { is: { AND: [GIVEN_UP, IMPORT_FAILED] } } },
    });
    return count;
  }

  /**
   * Deletes a project whose creation was given up.
   *
   * @param projectId - Whose creation was given up.
   * @returns Whether it was deleted.
   * @throws {Error} Only on a storage failure.
   */
  discard(projectId: ProjectId): Promise<boolean> {
    return this.deleteWhen(projectId.value, GIVEN_UP);
  }

  /**
   * Deletes the access tokens of projects whose import was never queued;
   * {@link UnfinishedProjects.dropUnqueuedCredentials} says which.
   *
   * @param before - The latest moment at which a deleted token was stored.
   * @returns How many tokens were deleted.
   * @throws {Error} Only on a storage failure.
   */
  async dropUnqueuedCredentials(before: Date): Promise<number> {
    const { count } = await this.prisma.gitCredential.deleteMany({
      where: { createdAt: { lte: before }, project: { is: { members: { none: {} }, gitOperations: { none: {} }, fileNodes: { none: {} } } } },
    });
    return count;
  }

  /**
   * Finds projects that were given up long ago; {@link UnfinishedProjects.findAbandoned} says which.
   *
   * @param before - The latest moment at which such a project, its files or its git operations changed.
   * @param limit - Most projects to find.
   * @param except - Projects to leave out.
   * @returns The oldest ones first.
   * @throws {Error} Only on a storage failure.
   */
  async findAbandoned(before: Date, limit: number, except: readonly ProjectId[]): Promise<ProjectId[]> {
    const found = await this.prisma.project.findMany({
      where: { AND: [abandoned(before), { id: { notIn: except.map(({ value }) => value) } }] },
      orderBy: { createdAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    return found.map(({ id }) => ProjectId.create(id));
  }

  /**
   * Deletes a project if it is still given up.
   *
   * @param projectId - A project that was found.
   * @param before - The moment it was looked for with.
   * @returns Whether it was deleted.
   * @throws {Error} Only on a storage failure.
   */
  deleteAbandoned(projectId: ProjectId, before: Date): Promise<boolean> {
    return this.deleteWhen(projectId.value, abandoned(before));
  }

  /**
   * Deletes a project if it still qualifies. The lock comes first: a member, a file or an operation that is being
   * added points at this row, so it is there when the condition is read, or it can no longer be added.
   */
  private deleteWhen(id: string, condition: Prisma.ProjectWhereInput): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT 1 FROM "Project" WHERE "id" = ${id}::uuid FOR UPDATE`;
      const { count } = await transaction.project.deleteMany({ where: { AND: [{ id }, condition] } });
      return count > 0;
    }, { isolationLevel: 'ReadCommitted' });
  }
}
