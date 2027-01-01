import { ProjectId } from '../../value-objects/ids/project-id';
import { Result } from '../../types/result';

/**
 * Port for ending the live editing sessions of a project, or of files in one, that were deleted.
 *
 * People may have them open while somebody else deletes them. Without this they would go on typing into
 * documents that nothing saves any more. What they typed last is dropped, never written back.
 */
export interface CollaborativeRoomCloser {
  /**
   * Disconnects everyone who has the project open and tells them why.
   *
   * @param projectId - The project, whose records are already gone.
   * @returns Success once they are disconnected; or an error when the request could not be delivered
   *   (for instance, the collaboration server is unreachable or did not answer in time).
   */
  closeProject(projectId: ProjectId): Promise<Result<void, Error>>;

  /**
   * Disconnects everyone who has a deleted file of a project open and tells them why. The collaboration server
   * looks up itself which documents are gone.
   *
   * @param projectId - The project, which is still there; the records of its deleted files are already gone.
   * @returns Success once they are disconnected; or an error as {@link closeProject} gives it.
   */
  closeDeletedDocuments(projectId: ProjectId): Promise<Result<void, Error>>;
}
