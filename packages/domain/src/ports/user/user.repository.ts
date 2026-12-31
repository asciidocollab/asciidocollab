import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';
import { Email } from '../../value-objects/identity/email';
import { ProjectId } from '../../value-objects/ids/project-id';

/** What a change depends on besides the fields it changes. */
export interface SaveChangesOptions {
  /** Refuses the change when the password is no longer the loaded one, for a change that was allowed by checking it. */
  readonly samePassword?: boolean;
}

/** Most users one search returns. */
export const USER_SEARCH_MAX_RESULTS = 10;

/** Whom a search by name leaves out. */
export interface UserSearchFilter {
  /** Its members are not found. */
  readonly notInProject: ProjectId;
  /** True to leave out everybody whose address is not verified. */
  readonly verifiedOnly: boolean;
}

/**
 * Repository interface for managing User persistence.
 * Handles storage and retrieval of User entities by their identifiers.
 */
export interface UserRepository {
  /**
   * Finds a user by their unique identifier.
   * 
   * @param id - The unique identifier of the user.
   * @returns The user if found, null otherwise.
   */
  findById(id: UserId): Promise<User | null>;

  /**
   * Finds a user by their email address.
   * 
   * @param email - The email address to search for.
   * @returns The user if found, null otherwise.
   */
  findByEmail(email: Email): Promise<User | null>;

  /**
   * Persists a user entity (create or update).
   *
   * @param user - The user entity to save.
   * @returns A promise that resolves when the operation completes.
   */
  save(user: User): Promise<void>;

  /**
   * Stores what differs between a user as it was loaded and as it should become, and nothing else.
   *
   * A request can hold a loaded user for a while. Storing all of it would bring back what was changed in
   * between, such as administrator rights that were taken away or a password that was reset. The change is
   * therefore refused as a whole when the user is gone, or when the password, the administrator rights, the
   * email address or its verification is to be changed and no longer is what was loaded.
   *
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the changes applied.
   * @param options - What else has to be as it was loaded.
   * @returns True when the change was stored, false when it was refused.
   */
  saveChanges(loaded: User, updated: User, options?: SaveChangesOptions): Promise<boolean>;

  /**
   * Returns true if at least one user exists in the repository.
   *
   * @returns True when any user record exists, false when the repository is empty.
   */
  hasAny(): Promise<boolean>;

  /**
   * Finds users by a part of their display name, in any case. Every character of it stands for itself.
   *
   * @param part - What the name has to contain.
   * @param filter - Which of them to leave out.
   * @returns At most {@link USER_SEARCH_MAX_RESULTS} of them, in the order of their names.
   */
  searchByName(part: string, filter: UserSearchFilter): Promise<User[]>;

  /**
   * Returns all users in the system.
   *
   * @returns An array of all user entities.
   */
  findAll(): Promise<User[]>;

  /**
   * Hard-deletes a user by ID.
   *
   * @param id - The unique identifier of the user to delete.
   * @returns A promise that resolves when the user is deleted.
   */
  delete(id: UserId): Promise<void>;

  /**
   * Returns the count of users with isAdmin=true.
   *
   * @returns The number of admin users.
   */
  countAdmins(): Promise<number>;
}
