import { PrismaClient } from '@prisma/client';
import {
  type AuditLog,
  type FileNode,
  type ProjectMember,
  Project,
  ProjectId,
  UserId,
  ProjectName,
  FileNodeId,
  Timestamps,
  ProjectRepository,
  PaginationParameters,
  PaginatedProjects,
  isSpellcheckLanguage,
} from '@asciidocollab/domain';
import { toPersistenceAuditLog } from '../admin/prisma-audit-log.repository';
import { NOT_YET, takeTurn, WORK_TIMEOUT_MS } from '../file-tree/file-in-place';
import { toPersistenceFileNode } from '../file-tree/prisma-file-node.repository';
import { toPersistenceProjectMember } from './prisma-project-member.repository';

/** How long a deletion may take, in ms: far longer than that of the largest project does. */
const DELETE_TIMEOUT_MS = 600_000;

/**
 * Prisma-backed implementation of the `ProjectRepository` interface.
 * Maps between domain `Project` entities and the `Project` database table,
 * including tags stored as a JSON array and nullable description.
 */
export class PrismaProjectRepository implements ProjectRepository {
  /**
   * Creates a new PrismaProjectRepository.
   *
   * @param prisma - The Prisma client used for database operations.
   */
  constructor(
    /** The Prisma client used for database operations. */
    private readonly prisma: PrismaClient,
  ) {}

  /**
   * @param id - The unique identifier of the project.
   * @returns The project if found, null otherwise.
   */
  async findById(id: ProjectId): Promise<Project | null> {
    const record = await this.prisma.project.findUnique({ where: { id: id.value } });
    return record ? toDomainProject(record) : null;
  }

  /**
   * Finds all projects where the user is a member.
   *
   * @param userId - The unique identifier of the user.
   * @param pagination - Pagination parameters.
   * @param archivedOnly - When true, return only archived projects; when false, return only active ones.
   * @returns Paginated list of projects.
   */
  async findByMemberId(
    userId: UserId,
    pagination: PaginationParameters,
    archivedOnly = false,
  ): Promise<PaginatedProjects> {
    const where: Record<string, unknown> = {
      members: { some: { userId: userId.value } },
      archivedAt: archivedOnly ? { not: null } : null,
    };

    const [records, total] = await Promise.all([
      this.prisma.project.findMany({
        where,
        skip: (pagination.page - 1) * pagination.limit,
        take: pagination.limit,
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.project.count({ where }),
    ]);
    return {
      projects: records.map(toDomainProject),
      total,
      page: pagination.page,
      limit: pagination.limit,
      totalPages: Math.ceil(total / pagination.limit),
    };
  }

  /**
   * Stores the project and what belongs to it from the start in one transaction. It holds the owner's row, shared, so
   * the removal of that account comes before or after it and never in between.
   *
   * @param project - What to store, not stored before.
   * @param rootFolder - Its folder at `/`.
   * @param owner - Who owns it.
   * @param entry - What the audit log says of it.
   * @returns True once it is stored; false, with nothing done, when the owner has no account any more.
   * @throws {DatabaseContentionError} When a removal of the account under way did not end in time.
   * @throws {Error} On a database failure.
   */
  async create(project: Project, rootFolder: FileNode, owner: ProjectMember, entry: AuditLog): Promise<boolean> {
    const { value: userId } = owner.userId;
    return takeTurn(this.prisma, WORK_TIMEOUT_MS, async (transaction) => {
      const [account] = await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR KEY SHARE SKIP LOCKED
      `;
      if (!account) return (await transaction.user.count({ where: { id: userId } })) === 0 ? false : NOT_YET;
      await transaction.project.create({ data: toPersistenceProject(project) });
      await transaction.fileNode.create({ data: toPersistenceFileNode(rootFolder) });
      await transaction.projectMember.create({ data: toPersistenceProjectMember(owner) });
      await transaction.auditLog.create({ data: toPersistenceAuditLog(entry) });
      return true;
    });
  }

  /**
   * Creates or updates a project. Uses upsert so the same method
   * handles both insert and update.
   * 
   * @param project - The project entity to persist.
   */
  async save(project: Project): Promise<void> {
    const data = toPersistenceProject(project);
    await this.prisma.project.upsert({
      where: { id: project.id.value },
      create: data,
      update: data,
    });
  }

  /**
   * Archives a project by setting archivedAt timestamp.
   *
   * @param id - The unique identifier of the project to archive.
   * @param archivedAt - The archive timestamp.
   */
  async archive(id: ProjectId, archivedAt: Date): Promise<void> {
    await this.prisma.project.update({
      where: { id: id.value },
      data: { archivedAt },
    });
  }

  /**
   * Restores an archived project by setting archivedAt to null.
   *
   * @param id - The unique identifier of the project to restore.
   */
  async restore(id: ProjectId): Promise<void> {
    await this.prisma.project.update({
      where: { id: id.value },
      data: { archivedAt: null },
    });
  }

  /**
   * Deletes the project's row, and with it every row that belongs to it, adds the audit entry, and has the files taken
   * away right before the commit. The rows of its files are held from then on, so a write into one is over or finds it gone.
   *
   * @param id - Whose row goes.
   * @param takeAway - Takes its files out of the way.
   * @param entry - What the audit log says of it.
   * @returns True once deleted; false when there is no such project.
   * @throws {DatabaseContentionError} When the database ended the transaction for another's sake.
   * @throws {Error} Whatever `takeAway` throws, or a database failure.
   */
  async deleteWithFiles(id: ProjectId, takeAway: () => Promise<void>, entry: AuditLog): Promise<boolean> {
    return takeTurn(this.prisma, DELETE_TIMEOUT_MS, async (transaction) => {
      const { count } = await transaction.project.deleteMany({ where: { id: id.value } });
      if (count === 0) return false;
      await transaction.auditLog.create({ data: toPersistenceAuditLog(entry) });
      await takeAway();
      return true;
    });
  }

  /**
   * Holds the project's row, shared, in a transaction around the work, which keeps a deletion waiting.
   *
   * @param id - Whose row is held.
   * @param work - What to do; it must not query the database.
   * @param waitMs - How long to wait for a deletion under way.
   * @returns What the work returned; null, without running it, when there is no such project.
   * @throws {DatabaseContentionError} When a deletion under way did not end in time.
   * @throws {Error} Whatever the work throws, or a database failure.
   */
  async whileThere<T>(id: ProjectId, work: () => Promise<T>, waitMs?: number): Promise<{ readonly value: T } | null> {
    return takeTurn(this.prisma, WORK_TIMEOUT_MS, async (transaction) => {
      const [project] = await transaction.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "Project" WHERE "id" = ${id.value}::uuid FOR KEY SHARE SKIP LOCKED
      `;
      if (project) return { value: await work() };
      return (await transaction.project.count({ where: { id: id.value } })) === 0 ? null : NOT_YET;
    }, waitMs);
  }

  /**
   * @param id - The unique identifier of the project to delete.
   */
  async delete(id: ProjectId): Promise<void> {
    await this.prisma.project.deleteMany({ where: { id: id.value } });
  }
}

function toDomainProject(record: {
  id: string; name: string; description: string | null;
  tags: unknown; archivedAt: Date | null; mainFileNodeId?: string | null; language?: string | null;
  createdAt: Date; updatedAt: Date;
}): Project {
  return new Project(
    ProjectId.create(record.id),
    ProjectName.create(record.name),
    record.description,
    Array.isArray(record.tags) ? record.tags.filter((t): t is string => typeof t === 'string') : [],
    null,
    new Timestamps(record.createdAt, record.updatedAt),
    record.archivedAt,
    record.mainFileNodeId ? FileNodeId.create(record.mainFileNodeId) : null,
    // A corrupt/unknown stored language must not break loading — treat it as unset.
    record.language && isSpellcheckLanguage(record.language) ? record.language : null,
  );
}

function toPersistenceProject(project: Project): {
  id: string; name: string; description: string | null;
  tags: string[]; mainFileNodeId: string | null; language: string | null;
  createdAt: Date; updatedAt: Date;
} {
  return {
    id: project.id.value,
    name: project.name.value,
    description: project.description,
    tags: [...project.tags],
    mainFileNodeId: project.mainFileNodeId?.value ?? null,
    language: project.language,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}
