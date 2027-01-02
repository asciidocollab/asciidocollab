import { Project } from '../../entities/project';
import { ProjectMember } from '../../entities/project-member';
import { FileNode } from '../../entities/file-node';
import { AuditLog } from '../../entities/audit-log';
import { UserId } from '../../value-objects/ids/user-id';
import { ProjectName } from '../../value-objects/project/project-name';
import { ProjectId } from '../../value-objects/ids/project-id';
import { FileNodeId } from '../../value-objects/ids/file-node-id';
import { FileNodeType } from '../../value-objects/files/file-node-type';
import { FilePath } from '../../value-objects/files/file-path';
import { Role } from '../../value-objects/identity/role';
import { AuditLogId } from '../../value-objects/ids/audit-log-id';
import { ProjectRepository } from '../../ports/project/project.repository';
import { UserNotFoundError } from '../../errors/auth/user-not-found';
import { Result } from '../../types/result';
import { randomUUID } from 'crypto';

/** Result returned on successful project creation. */
export interface CreateProjectResult {
  /** The identifier of the newly created project. */
  projectId: ProjectId;
  /** The identifier of the automatically created root folder. */
  rootFolderId: FileNodeId;
  /** The role assigned to the creator (always `'owner'`). */
  ownerRole: string;
}

/**
 * Creates a new project with a root folder, makes the creator its owner,
 * and records an audit log entry.
 * Requires the actorId to exist as a registered user.
 */
export class CreateProjectUseCase {
  /**
   * @param projectRepo - Stores the project with its root folder, its owner and the audit entry in one step.
   */
  constructor(private readonly projectRepo: ProjectRepository) {}

  /**
   * Creates a new project with a root folder, makes the creator its owner, and records an audit log entry: all of
   * it or nothing, so no project is left without an owner when the creator's account is removed at that moment.
   *
   * @param actorId - The user who is creating the project.
   * @param name - The validated project name.
   * @param description - An optional project description.
   * @param initialTags - Tags to associate with the project on creation.
   * @returns The ids of the project and its root folder, and the creator's role; or `UserNotFoundError` when the
   *   creator has no account any more.
   * @throws {Error} On a storage failure.
   */
  async execute(
    actorId: UserId,
    name: ProjectName,
    description: string | null,
    initialTags: string[],
  ): Promise<Result<CreateProjectResult, UserNotFoundError>> {
    const projectId = ProjectId.create(randomUUID());
    const rootFolderId = FileNodeId.create(randomUUID());
    const role = Role.create('owner');

    const project = new Project(projectId, name, description, initialTags, rootFolderId);
    const rootFolder = new FileNode(rootFolderId, projectId, null, name.value, FileNodeType.create('folder'), FilePath.create('/'));
    const owner = new ProjectMember(projectId, actorId, role, new Date());
    const entry = new AuditLog(AuditLogId.create(randomUUID()), actorId, projectId, 'project.created', 'Project', projectId.value);

    const isCreated = await this.projectRepo.create(project, rootFolder, owner, entry);
    if (!isCreated) return { success: false, error: new UserNotFoundError(actorId.value) };
    return { success: true, value: { projectId, rootFolderId, ownerRole: role.value } };
  }
}
