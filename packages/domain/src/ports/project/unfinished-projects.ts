import type { ProjectId } from '../../value-objects/ids/project-id';

/**
 * Projects that were started and never handed to anybody. Creating, copying or importing one ends with its
 * first member; one without members that nothing works on any more is out of everybody's reach.
 */
export interface UnfinishedProjects {
  /**
   * Deletes the access tokens of imports that ended without a project. The project stays, so that whoever
   * waits for the import can still read how it ended.
   *
   * @param projectId - The one project to look at; every project when left out.
   * @returns How many tokens were deleted. None of a project with a member, with an import that succeeded or
   *   with an operation that waits or runs.
   * @throws {Error} Only on a storage failure.
   */
  dropCredentials(projectId?: ProjectId): Promise<number>;

  /**
   * Deletes a project whose creation was given up.
   *
   * @param projectId - Whose creation was given up.
   * @returns Whether it was deleted; never when it has a member or an operation that waits or runs.
   * @throws {Error} Only on a storage failure.
   */
  discard(projectId: ProjectId): Promise<boolean>;

  /**
   * Deletes the access tokens of projects whose import was never queued. Without a file, a member or an import, nobody
   * can use such a token.
   *
   * @param before - The latest moment at which a deleted token was stored. An import is queued right after its token
   *   is stored, so a moment some time ago leaves every import alone that is about to be queued.
   * @returns How many tokens were deleted.
   * @throws {Error} Only on a storage failure.
   */
  dropUnqueuedCredentials(before: Date): Promise<number>;

  /**
   * Finds projects that were given up long ago: without members, untouched since a moment, with nothing working on
   * them, and either without the root folder every finished project has or with an import that failed.
   *
   * @param before - The latest moment at which such a project, its files or its git operations changed.
   * @param limit - Most projects to find.
   * @param except - Projects to leave out.
   * @returns The oldest ones first; fewer than the limit when there are no more.
   * @throws {Error} Only on a storage failure.
   */
  findAbandoned(before: Date, limit: number, except: readonly ProjectId[]): Promise<ProjectId[]>;

  /**
   * Deletes a project if it is still one that {@link UnfinishedProjects.findAbandoned} finds.
   *
   * @param projectId - A project that was found.
   * @param before - The moment it was looked for with.
   * @returns Whether it was deleted.
   * @throws {Error} Only on a storage failure.
   */
  deleteAbandoned(projectId: ProjectId, before: Date): Promise<boolean>;
}
