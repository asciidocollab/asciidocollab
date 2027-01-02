import type { AuditLog } from '../../entities/audit-log';
import type { FileNode } from '../../entities/file-node';
import { Project } from '../../entities/project';
import type { ProjectMember } from '../../entities/project-member';
import { ProjectId } from '../../value-objects/ids/project-id';
import { UserId } from '../../value-objects/ids/user-id';

/**
 * Pagination parameters for listing projects.
 */
export interface PaginationParameters {
  /** The page number to retrieve (1-based). */
  page: number;
  /** The maximum number of items per page. */
  limit: number;
}

/**
 * Paginated result of projects.
 */
export interface PaginatedProjects {
  /** The list of projects for the current page. */
  projects: Project[];
  /** Total number of projects matching the query. */
  total: number;
  /** Current page number. */
  page: number;
  /** Number of items per page. */
  limit: number;
  /** Total number of pages. */
  totalPages: number;
}

/**
 * Repository interface for managing Project persistence.
 * Handles storage and retrieval of Project entities by their identifiers.
 */
export interface ProjectRepository {
  /**
   * Finds a project by its unique identifier.
   * 
   * @param id - The unique identifier of the project.
   * @returns The project if found, null otherwise.
   */
  findById(id: ProjectId): Promise<Project | null>;

  /**
   * Finds all projects where the user is a member.
   *
   * @param userId - The unique identifier of the user.
   * @param pagination - Pagination parameters.
   * @param archivedOnly - When true, return only archived projects; when false, return only active ones.
   * @returns Paginated list of projects.
   */
  findByMemberId(
    userId: UserId,
    pagination: PaginationParameters,
    archivedOnly?: boolean,
  ): Promise<PaginatedProjects>;

  /**
   * Stores a new project with its root folder and its first owner, and records that in the audit log, all or nothing.
   * When the owner's account is being removed at that moment, this waits until that is over.
   *
   * @param project - What to store, not stored before.
   * @param rootFolder - Its folder at `/`.
   * @param owner - Who owns it.
   * @param entry - What the audit log says of it.
   * @returns True once it is stored; false, with nothing done, when the owner has no account any more.
   * @throws {Error} On a storage failure; nothing is stored then, unless only the answer was lost.
   */
  create(project: Project, rootFolder: FileNode, owner: ProjectMember, entry: AuditLog): Promise<boolean>;

  /**
   * Persists a project entity (create or update).
   * 
   * @param project - The project entity to save.
   * @returns A promise that resolves when the operation completes.
   */
  save(project: Project): Promise<void>;

  /**
   * Archives a project by setting archivedAt timestamp.
   * 
   * @param id - The unique identifier of the project to archive.
   * @param archivedAt - The archive timestamp.
   * @returns A promise that resolves when the operation completes.
   */
  archive(id: ProjectId, archivedAt: Date): Promise<void>;

  /**
   * Restores an archived project by setting archivedAt to null.
   * 
   * @param id - The unique identifier of the project to restore.
   * @returns A promise that resolves when the operation completes.
   */
  restore(id: ProjectId): Promise<void>;

  /**
   * Removes a project with all its records, records that in the audit log and has its files taken away, all or nothing. No write into one of its
   * files and no addition to it runs meanwhile.
   *
   * @param id - The project.
   * @param takeAway - Takes its files out of the way; run last. When saving fails after it, they are the caller's
   *   to put back.
   * @param entry - What the audit log says of it; not scoped to the project, which is gone by then.
   * @returns True once it is deleted; false, with nothing done, when there is no such project.
   * @throws {Error} Whatever `takeAway` throws, or a storage failure; the project is then still there, unless only
   *   the answer was lost.
   */
  deleteWithFiles(id: ProjectId, takeAway: () => Promise<void>, entry: AuditLog): Promise<boolean>;

  /**
   * Runs work while a project can not be deleted, by any process. When a deletion is under way, the work waits
   * until that is over.
   *
   * @param id - The project to keep.
   * @param work - What to do; it only touches the disk.
   * @param waitMs - How long to wait for a deletion under way, in ms; left out, longer than one should take.
   * @returns What the work returned; null, without running it, when there is no such project.
   * @throws {Error} Whatever the work throws; or a storage failure, or a deletion that took longer.
   */
  whileThere<T>(id: ProjectId, work: () => Promise<T>, waitMs?: number): Promise<{ readonly value: T } | null>;

  /**
   * Removes a project by its unique identifier.
   * 
   * @param id - The unique identifier of the project to delete.
   * @returns A promise that resolves when the operation completes.
   */
  delete(id: ProjectId): Promise<void>;
}
