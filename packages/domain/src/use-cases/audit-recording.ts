import { AuditLog } from '../entities/audit-log';
import { AuditLogId } from '../value-objects/ids/audit-log-id';
import { UserId } from '../value-objects/ids/user-id';
import { ProjectId } from '../value-objects/ids/project-id';
import { AuditLogRepository } from '../ports/admin/audit-log.repository';
import { Logger } from '../ports/observability/logger';
import { RequestContext } from '../types/request-context';
import { withOrigin } from './audit-metadata';
import { AUDIT_AUTHZ_DENIED } from '../audit-actions';
import { randomUUID } from 'crypto';

/**
 * Best-effort persistence of an audit record: the write must never fail the
 * surrounding operation (e.g. It runs after an already-committed, non-retryable
 * change), but its failure must remain observable rather than silently dropped
 * Swallows the error and reports it via the optional logger.
 *
 * Takes a `build` factory rather than a prebuilt record so that **both** building
 * the record (id/value-object validation, metadata shaping) and saving it are
 * inside the best-effort boundary — a construction-time throw can no longer
 * escape and convert the business outcome into a failure.
 *
 * @param repo - Audit-log repository.
 * @param build - Factory that constructs the record to persist.
 * @param logger - Optional observability sink for the swallowed failure.
 */
export async function saveAuditBestEffort(
  repo: Pick<AuditLogRepository, 'save'>,
  build: () => AuditLog,
  logger?: Logger,
): Promise<void> {
  try {
    await repo.save(build());
  } catch (error) {
    logger?.warn('failed to record audit event', { error });
  }
}

/** Describes a successful, auditable governance action to record. */
export interface AuditSuccessRecord {
  /** The user who performed the action, or null for system actions. */
  readonly actorId: UserId | null;
  /** Project scope, or null for global actions. */
  readonly projectId: ProjectId | null;
  /** The action type (e.g. `file.created`, `auth.registered`). */
  readonly action: string;
  /** The kind of resource acted upon (e.g. `FileNode`, `Project`, `User`). */
  readonly resourceType: string;
  /** The id of the resource acted upon. */
  readonly resourceId: string;
  /** Action-specific metadata; the request origin is merged in automatically. */
  readonly metadata?: Record<string, unknown>;
  /** Request origin, captured into the audit metadata. */
  readonly context?: RequestContext;
}

/**
 * Shapes the audit entry of a governance action: its id, its time and the merged origin.
 *
 * @param record - The action to record.
 * @param at - When it happened.
 * @param id - The id of the entry; a new one without it.
 * @returns The entry, not stored yet.
 */
export function auditEntryOf(record: AuditSuccessRecord, at = new Date(), id = AuditLogId.create(randomUUID())): AuditLog {
  return new AuditLog(
    id,
    record.actorId,
    record.projectId,
    record.action,
    record.resourceType,
    record.resourceId,
    at,
    withOrigin(record.metadata ?? {}, record.context),
  );
}

/**
 * Best-effort record of a successful governance action. Centralizes the
 * success-record shape — id generation, timestamp, and origin-metadata merge —
 * so the use cases that audit a completed mutation don't each hand-roll it, and
 * so a record failure can never convert an already-committed success into an error
 * The success-path counterpart to {@link recordAuthorizationDenial}.
 *
 * @param repo - Audit-log repository.
 * @param record - The action to record.
 * @param logger - Optional observability sink for a swallowed failure.
 */
export async function recordAuditSuccess(
  repo: Pick<AuditLogRepository, 'save'>,
  record: AuditSuccessRecord,
  logger?: Logger,
): Promise<void> {
  await saveAuditBestEffort(repo, () => auditEntryOf(record), logger);
}

/** Describes an authorization denial to record (`authz.denied`). */
export interface AuthorizationDenial {
  /** The user whose action was denied. */
  readonly actorId: UserId;
  /** Project scope, or null. */
  readonly projectId: ProjectId | null;
  /** The kind of resource access was denied to (e.g. `FileNode`, `Project`). */
  readonly resourceType: string;
  /** The id of the resource access was denied to. */
  readonly resourceId: string;
  /** Short machine-readable reason (e.g. `not_a_project_member`). */
  readonly reason: string;
  /** Request origin, captured into the audit metadata. */
  readonly context?: RequestContext;
}

/** Most refusals of one person that are recorded in a window. */
const DENIALS_PER_WINDOW = 60;

/** How long a window lasts, from the first refusal in it. */
const DENIAL_WINDOW_MS = 60_000;

/** The refusals of one person in the window that runs. */
interface DenialWindow {
  count: number;
  /** Where to say how many were left out; that of the latest refusal that had one. */
  logger?: Logger;
}

/** The windows that run in this process, by person. Each removes itself when it ends. */
const denialWindows = new Map<string, DenialWindow>();

/**
 * Counts a refusal, and tells whether it is still one of those that are recorded. How many were not is logged once,
 * when the window ends.
 *
 * @param actorId - Who was refused.
 * @param logger - Where to say how many were left out.
 * @returns False once this person has as many entries as a window takes.
 */
function isWithinDenialLimit(actorId: UserId, logger?: Logger): boolean {
  const running = denialWindows.get(actorId.value);
  const window: DenialWindow = running ?? { count: 0 };
  if (running === undefined) {
    denialWindows.set(actorId.value, window);
    setTimeout(() => {
      denialWindows.delete(actorId.value);
      const leftOut = window.count - DENIALS_PER_WINDOW;
      if (leftOut > 0) window.logger?.warn('refused requests were left out of the audit log', { actorId: actorId.value, leftOut });
    }, DENIAL_WINDOW_MS).unref();
  }
  window.count += 1;
  window.logger = logger ?? window.logger;
  return window.count <= DENIALS_PER_WINDOW;
}

/**
 * Best-effort record of an `authz.denied` governance event. Centralizes the
 * denial-record shape so the ~dozen authorization boundaries don't hand-roll it,
 * and so a denial-record failure can never convert a clean 403 into a 500.
 *
 * An entry can only belong to a project that exists. When it cannot be stored with its project, it is stored without
 * one and names the project that was asked for in its metadata. Of one person, 60 refusals a minute are recorded.
 *
 * @param repo - Audit-log repository.
 * @param denial - The denial details.
 * @param logger - Optional observability sink.
 */
export async function recordAuthorizationDenial(
  repo: AuditLogRepository,
  denial: AuthorizationDenial,
  logger?: Logger,
): Promise<void> {
  if (!isWithinDenialLimit(denial.actorId, logger)) return;
  const { projectId, reason } = denial;
  // One id for both tries: when the first was stored after all, the second is not another entry.
  const [at, id] = [new Date(), AuditLogId.create(randomUUID())];
  const entry = (scope: ProjectId | null, metadata: Record<string, unknown>) => auditEntryOf({ ...denial, projectId: scope, action: AUDIT_AUTHZ_DENIED, metadata }, at, id);
  if (projectId !== null) {
    try {
      await repo.save(entry(projectId, { reason }));
      return;
    } catch {
      // Tried again below, where a failure is logged.
    }
  }
  await saveAuditBestEffort(repo, () => entry(null, projectId === null ? { reason } : { reason, projectId: projectId.value }), logger);
}
