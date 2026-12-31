import type { Prisma } from '@prisma/client';
import { User, UserId, Email, Timestamps, UserRepository, USER_SEARCH_MAX_RESULTS } from '@asciidocollab/domain';
import type { RegistrationMethod, SaveChangesOptions, UserSearchFilter } from '@asciidocollab/domain';

/**
 * Prisma-backed implementation of the `UserRepository` interface.
 * Maps between domain `User` entities and the `User` database table.
 */
export class PrismaUserRepository implements UserRepository {
  /** Creates a new PrismaUserRepository. */
  constructor(
    /** Runs the database operations: the client itself, or a transaction they are part of. */
    private readonly prisma: Prisma.TransactionClient,
  ) {}

  /**
   * @param id - The unique identifier of the user.
   * @returns The user if found, null otherwise.
   */
  async findById(id: UserId): Promise<User | null> {
    const record = await this.prisma.user.findUnique({ where: { id: id.value } });
    return record ? toDomainUser(record) : null;
  }

  /**
   * @param email - The email address to look up.
   * @returns The user if found, null otherwise.
   */
  async findByEmail(email: Email): Promise<User | null> {
    const record = await this.prisma.user.findUnique({ where: { email: email.value } });
    return record ? toDomainUser(record) : null;
  }

  /**
   * Creates or updates a user. Uses Prisma upsert so the same method
   * handles both insert and update based on whether the ID already exists.
   *
   * @param user - The user entity to persist.
   */
  async save(user: User): Promise<void> {
    const data = toPersistenceUser(user);
    await this.prisma.user.upsert({
      where: { id: user.id.value },
      create: data,
      update: data,
    });
  }

  /**
   * Writes the columns that differ in one conditional statement, so nothing read earlier is written back.
   *
   * @param loaded - The user as this request read it.
   * @param updated - The same user with the changes applied.
   * @param options - What else has to be as it was loaded.
   * @returns True when the change was stored, false when the user is gone or was changed in between.
   */
  async saveChanges(loaded: User, updated: User, { samePassword = false }: SaveChangesOptions = {}): Promise<boolean> {
    const before = toPersistenceUser(loaded);
    const after = toPersistenceUser(updated);
    const loadedColumns = new Map<string, unknown>(Object.entries(before));
    const changed = Object.entries(after).filter(
      ([column, value]) => JSON.stringify(value) !== JSON.stringify(loadedColumns.get(column)),
    );
    const { count } = await this.prisma.user.updateMany({
      where: {
        id: before.id,
        ...(after.passwordHash === before.passwordHash && !samePassword ? {} : { passwordHash: before.passwordHash }),
        ...(after.isAdmin === before.isAdmin ? {} : { isAdmin: before.isAdmin }),
        ...(after.email === before.email ? {} : { email: before.email }),
        ...(after.emailVerified === before.emailVerified ? {} : { emailVerified: before.emailVerified }),
      },
      data: Object.fromEntries(changed),
    });
    return count > 0;
  }

  /**
   * @returns True when at least one user row exists in the database.
   */
  async hasAny(): Promise<boolean> {
    return (await this.prisma.user.count({ take: 1 })) > 0;
  }

  /** Returns all user records in the database. */
  async findAll(): Promise<User[]> {
    const records = await this.prisma.user.findMany();
    return records.map(toDomainUser);
  }

  /** Hard-deletes the user with the given ID from the database. */
  async delete(id: UserId): Promise<void> {
    await this.prisma.user.deleteMany({ where: { id: id.value } });
  }

  /** Returns the number of users with the admin flag set. */
  async countAdmins(): Promise<number> {
    return this.prisma.user.count({ where: { isAdmin: true } });
  }

  /**
   * Finds users by a part of their display name, in any case. Prisma hands the text to `ILIKE` as it is, so the
   * characters that mean something there are escaped.
   *
   * @param part - What the name has to contain.
   * @param filter - Which of them to leave out.
   * @param filter.notInProject - Its members are not found.
   * @param filter.verifiedOnly - True to leave out everybody whose address is not verified.
   * @returns The first of them by name.
   */
  async searchByName(part: string, { notInProject, verifiedOnly }: UserSearchFilter): Promise<User[]> {
    const records = await this.prisma.user.findMany({
      where: {
        displayName: { contains: part.replaceAll(/[\\%_]/g, String.raw`\$&`), mode: 'insensitive' },
        memberships: { none: { projectId: notInProject.value } },
        ...(verifiedOnly ? { emailVerified: true } : {}),
      },
      orderBy: [{ displayName: 'asc' }, { id: 'asc' }],
      take: USER_SEARCH_MAX_RESULTS,
    });
    return records.map(toDomainUser);
  }
}

function toDomainUser(record: {
  id: string; email: string; displayName: string; passwordHash: string | null;
  passwordHistory: string[]; samlSubject: string | null; mfaSecret: string | null;
  isAdmin: boolean; createdAt: Date; updatedAt: Date;
  emailVerified: boolean; registrationMethod: RegistrationMethod;
  avatarKey: string | null; appTheme: string;
}): User {
  return new User(
    UserId.create(record.id),
    Email.create(record.email),
    record.displayName,
    record.passwordHash,
    record.passwordHistory,
    record.samlSubject,
    record.mfaSecret,
    record.isAdmin,
    new Timestamps(record.createdAt, record.updatedAt),
    record.emailVerified,
    record.registrationMethod,
    record.avatarKey,
    record.appTheme,
  );
}

function toPersistenceUser(user: User): {
  id: string; email: string; displayName: string; passwordHash: string | null;
  passwordHistory: string[]; samlSubject: string | null; mfaSecret: string | null;
  isAdmin: boolean; createdAt: Date; updatedAt: Date;
  emailVerified: boolean; registrationMethod: RegistrationMethod;
  avatarKey: string | null; appTheme: string;
} {
  return {
    id: user.id.value,
    email: user.email.value,
    displayName: user.displayName,
    passwordHash: user.passwordHash,
    passwordHistory: user.passwordHistory,
    samlSubject: user.samlSubject,
    mfaSecret: user.mfaSecret,
    isAdmin: user.isAdmin,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    emailVerified: user.emailVerified,
    registrationMethod: user.registrationMethod,
    avatarKey: user.avatarKey,
    appTheme: user.appTheme,
  };
}
