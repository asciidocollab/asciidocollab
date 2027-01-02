import { Prisma } from '@prisma/client';
import type { PrismaClient } from '@prisma/client';
import { PermissionDeniedError, ProjectId, UserNotFoundError } from '@asciidocollab/domain';
import type { AuditLog, RemovedAccount, Result, TakenOverProject, UserId, UserRemoval } from '@asciidocollab/domain';
import { toPersistenceAuditLog } from '../admin/prisma-audit-log.repository';
import { openAt, toDomainEditSession } from '../agent/prisma-agent-edit-session.repository';
import { toDomainGrant, WITH_PROJECTS } from '../agent/prisma-agent-grant.repository';
import { untilItWins } from '../serializable-transaction';

/** How long the removal may wait for a connection, in ms. */
const MAX_WAIT_MS = 10_000;

/** How long it may run, in ms. Everything the person wrote loses its author, which takes a while for many years of work. */
const TIMEOUT_MS = 60_000;

/** Locks a user's row; whether they are an administrator, or null without a row. */
async function lockUser(transaction: Prisma.TransactionClient, { value: id }: UserId, strength: Prisma.Sql): Promise<boolean | null> {
  const [row] = await transaction.$queryRaw<{ isAdmin: boolean }[]>`SELECT "isAdmin" FROM "User" WHERE "id" = ${id}::uuid ${strength}`;
  return row?.isAdmin ?? null;
}

/**
 * Keeps both accounts as they are. A new membership, project or grant points at its user's row, so those for the
 * target wait until the account is gone and then fail. The actor's stay possible; only their rights can not change.
 * The locks are taken in the order of the ids, so two administrators who remove each other take turns.
 */
async function lockBoth(transaction: Prisma.TransactionClient, actorId: UserId, targetId: UserId) {
  const lockActor = () => lockUser(transaction, actorId, Prisma.sql`FOR SHARE`);
  const lockTarget = () => lockUser(transaction, targetId, Prisma.sql`FOR UPDATE`);
  if (actorId.value < targetId.value) {
    const actorIsAdmin = await lockActor();
    return { actorIsAdmin, targetIsAdmin: await lockTarget() };
  }
  const targetIsAdmin = await lockTarget();
  return { actorIsAdmin: await lockActor(), targetIsAdmin };
}

/**
 * Keeps the person's projects, their own memberships there and those of every owner. The projects come first, as
 * the deletion of a project takes its row before its members.
 */
async function lockProjects(transaction: Prisma.TransactionClient, { value: id }: UserId): Promise<ProjectId[]> {
  const theirs = Prisma.sql`SELECT "projectId" FROM "ProjectMember" WHERE "userId" = ${id}::uuid`;
  const projects = await transaction.$queryRaw<{ id: string }[]>`
    SELECT "id" FROM "Project" WHERE "id" IN (${theirs}) ORDER BY "id" FOR KEY SHARE`;
  await transaction.$executeRaw`
    SELECT 1 FROM "ProjectMember"
    WHERE "projectId" IN (${theirs}) AND ("userId" = ${id}::uuid OR "role" = 'OWNER')
    ORDER BY "projectId", "userId" FOR UPDATE`;
  return projects.map((project) => ProjectId.create(project.id));
}

/** Makes the actor an owner wherever the target is the only one. */
async function takeOver(transaction: Prisma.TransactionClient, actorId: UserId, targetId: UserId, at: Date): Promise<TakenOverProject[]> {
  const taken = await transaction.$queryRaw<{ id: string; name: string }[]>`
    WITH taken AS (
      INSERT INTO "ProjectMember" ("projectId", "userId", "role", "joinedAt")
      SELECT own."projectId", ${actorId.value}::uuid, 'OWNER'::"Role", ${at}::timestamp
      FROM "ProjectMember" own
      WHERE own."userId" = ${targetId.value}::uuid AND own."role" = 'OWNER' AND NOT EXISTS (
        SELECT 1 FROM "ProjectMember" other
        WHERE other."projectId" = own."projectId" AND other."role" = 'OWNER' AND other."userId" <> own."userId"
      )
      ON CONFLICT ("projectId", "userId") DO UPDATE SET "role" = 'OWNER'
      RETURNING "projectId"
    )
    SELECT project."id", project."name" FROM "Project" project JOIN taken ON taken."projectId" = project."id"
    ORDER BY project."name", project."id"`;
  return taken.map(({ id, name }) => ({ id: ProjectId.create(id), name }));
}

/** Reads the live grants, which nobody can change from here on, and what is open under them. */
async function readAgents(transaction: Prisma.TransactionClient, { value: userId }: UserId, at: Date) {
  await transaction.$executeRaw`
    SELECT 1 FROM "agent_grants" WHERE "userId" = ${userId}::uuid AND "state" <> 'REVOKED' ORDER BY "id" FOR UPDATE`;
  const grantRows = await transaction.agentGrant.findMany({
    where: { userId, state: { not: 'REVOKED' } },
    include: WITH_PROJECTS,
    orderBy: { id: 'asc' },
  });
  const sessionRows = await transaction.agentEditSession.findMany({ where: { grant: { userId }, ...openAt(at) } });
  const grants = grantRows
    .map((row) => toDomainGrant(row))
    // A grant that lost its last project reads as revoked, although its row does not say so.
    .filter((grant) => grant.state !== 'REVOKED')
    .map((grant) => grant.revoke('ACCOUNT_DELETED', at));
  return { grants, editSessions: sessionRows.map((row) => toDomainEditSession(row)) };
}

/** What a removal answers. */
type RemovalResult = Result<RemovedAccount, PermissionDeniedError | UserNotFoundError>;

/** PostgreSQL adapter of {@link UserRemoval}. */
export class PrismaUserRemoval implements UserRemoval {
  /**
   * @param prisma - The Prisma client used for database operations.
   */
  constructor(private readonly prisma: PrismaClient) {}

  /**
   * Removes an account in one transaction, as {@link UserRemoval.remove} says. It locks first and looks then, each
   * statement at read committed, so it sees everything that was stored before it got the locks. When the database
   * ends it because it and another transaction waited for each other, it starts over.
   *
   * @param actorId - The administrator who removes the account.
   * @param targetId - Whose account goes.
   * @param at - When.
   * @param describe - Builds the audit entry from the projects taken over.
   * @returns What went with the account, or why it was not removed.
   * @throws {DatabaseContentionError} When others held the rows for too long; nothing has changed.
   * @throws {Error} On another storage failure; nothing has changed.
   */
  remove(
    actorId: UserId,
    targetId: UserId,
    at: Date,
    describe: (takenOver: readonly TakenOverProject[]) => AuditLog,
  ): Promise<RemovalResult> {
    const attempt = async (transaction: Prisma.TransactionClient): Promise<RemovalResult> => {
      const { actorIsAdmin, targetIsAdmin } = await lockBoth(transaction, actorId, targetId);
      if (!actorIsAdmin) return { success: false, error: new PermissionDeniedError() };
      if (targetIsAdmin === null) return { success: false, error: new UserNotFoundError(targetId.value) };

      const memberOf = await lockProjects(transaction, targetId);
      const takenOver = await takeOver(transaction, actorId, targetId, at);
      const agents = await readAgents(transaction, targetId, at);
      // The memberships, sessions, links, grants and tokens go with the row they point at.
      await transaction.user.delete({ where: { id: targetId.value } });
      await transaction.auditLog.create({ data: toPersistenceAuditLog(describe(takenOver)) });
      return { success: true, value: { takenOver, memberOf, ...agents } };
    };
    const options = { isolationLevel: 'ReadCommitted', maxWait: MAX_WAIT_MS, timeout: TIMEOUT_MS } as const;
    return untilItWins(() => this.prisma.$transaction(attempt, options));
  }
}
