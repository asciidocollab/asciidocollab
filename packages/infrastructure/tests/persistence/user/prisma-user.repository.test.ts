import { UserRepository } from '@asciidocollab/domain';
import { PrismaClient } from '@prisma/client';
import { PrismaUserRepository } from '../../../src/persistence/user/prisma-user.repository';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';
import { createTestUser } from '../../helpers/test-data';
import { User, UserId, Email, ProjectId } from '@asciidocollab/domain';

/** The same user with some fields replaced, the way a use case builds it. */
function withFields(user: User, fields: Partial<Record<'displayName' | 'passwordHash', string>> & { isAdmin?: boolean }): User {
  return new User(
    user.id, user.email, fields.displayName ?? user.displayName, fields.passwordHash ?? user.passwordHash,
    user.passwordHistory, user.samlSubject, user.mfaSecret, fields.isAdmin ?? user.isAdmin, user.timestamps,
    user.emailVerified, user.registrationMethod, user.avatarKey, user.appTheme,
  );
}

describe('PrismaUserRepository', () => {
  let container: TestContainer;
  let client: PrismaClient;
  let repo: UserRepository;

  beforeAll(async () => {
    container = await startTestContainer();
    client = container.client;
    repo = new PrismaUserRepository(client);
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  beforeEach(async () => {
    await client.user.deleteMany();
  });

  async function storedUser(isAdmin: boolean): Promise<User> {
    const user = withFields(createTestUser(), { isAdmin, passwordHash: 'old-hash' });
    await repo.save(user);
    return user;
  }

  it('should save and find a user by id', async () => {
    const user = createTestUser();
    await repo.save(user);
    const found = await repo.findById(user.id);
    expect(found).not.toBeNull();
    expect(found!.id.value).toBe(user.id.value);
    expect(found!.email.value).toBe(user.email.value);
    expect(found!.displayName).toBe(user.displayName);
  });

  it('should return null when finding by non-existent id', async () => {
    const result = await repo.findById(UserId.create('00000000-0000-4000-8000-000000000001'));
    expect(result).toBeNull();
  });

  it('should find a user by email', async () => {
    const user = createTestUser();
    await repo.save(user);
    const found = await repo.findByEmail(user.email);
    expect(found).not.toBeNull();
    expect(found!.id.value).toBe(user.id.value);
  });

  it('should return null when finding by non-existent email', async () => {
    const result = await repo.findByEmail(Email.create('nonexistent@example.com'));
    expect(result).toBeNull();
  });

  it('should update an existing user on save', async () => {
    const user = createTestUser();
    await repo.save(user);

    const updatedUser = createTestUser({ id: user.id, displayName: 'Updated Name' });
    await repo.save(updatedUser);

    const found = await repo.findById(user.id);
    expect(found).not.toBeNull();
    expect(found!.displayName).toBe('Updated Name');
  });

  it('should handle null optional fields', async () => {
    const user = createTestUser({ passwordHash: null, samlSubject: 'saml|user', mfaSecret: null });
    await repo.save(user);
    const found = await repo.findById(user.id);
    expect(found).not.toBeNull();
    expect(found!.passwordHash).toBeNull();
    expect(found!.samlSubject).toBe('saml|user');
    expect(found!.mfaSecret).toBeNull();
  });

  it('hasAny reflects whether any users exist', async () => {
    expect(await repo.hasAny()).toBe(false);
    await repo.save(createTestUser({ email: Email.create('hasany@example.com') }));
    expect(await repo.hasAny()).toBe(true);
  });

  it('findAll returns every saved user', async () => {
    await repo.save(createTestUser({ email: Email.create('all1@example.com') }));
    await repo.save(createTestUser({ email: Email.create('all2@example.com') }));
    const all = await repo.findAll();
    expect(all).toHaveLength(2);
  });

  it('delete hard-removes a user', async () => {
    const user = createTestUser({ email: Email.create('delete-me@example.com') });
    await repo.save(user);
    await repo.delete(user.id);
    expect(await repo.findById(user.id)).toBeNull();
  });

  it('countAdmins counts only users with the admin flag', async () => {
    await repo.save(createTestUser({ email: Email.create('admin1@example.com'), isAdmin: true }));
    await repo.save(createTestUser({ email: Email.create('regular@example.com'), isAdmin: false }));
    expect(await repo.countAdmins()).toBe(1);
  });

  describe('searchByName', () => {
    const PROJECT = ProjectId.create('00000000-0000-4000-8000-0000000000aa');
    const names = async (part: string, verifiedOnly = false) => {
      const found = await repo.searchByName(part, { notInProject: PROJECT, verifiedOnly });
      return found.map((user) => user.displayName);
    };

    it('matches a part of the name in any case, in the order of the names, and never the address', async () => {
      await repo.save(createTestUser({ email: Email.create('zoe@example.com'), displayName: 'Zoe Coopersmith' }));
      await repo.save(createTestUser({ email: Email.create('alice@example.com'), displayName: 'Alice Cooper' }));
      await repo.save(createTestUser({ email: Email.create('cooper@example.com'), displayName: 'Bob Dylan' }));

      expect(await names('cOOper')).toEqual(['Alice Cooper', 'Zoe Coopersmith']);
      expect(await names('alice@example.com')).toEqual([]);
    });

    it.each(['%', '_', '\\'])('takes %s for the character itself', async (character) => {
      await repo.save(createTestUser({ email: Email.create('wildcard-one@example.com'), displayName: `Wild${character}card` }));
      await repo.save(createTestUser({ email: Email.create('wildcard-two@example.com'), displayName: 'Wildxcard' }));

      expect(await names(`d${character}c`)).toEqual([`Wild${character}card`]);
    });

    it('leaves out the members of the project', async () => {
      const inside = createTestUser({ email: Email.create('inside@example.com'), displayName: 'Searchable Inside' });
      await repo.save(inside);
      await repo.save(createTestUser({ email: Email.create('outside@example.com'), displayName: 'Searchable Outside' }));
      await client.project.create({ data: { id: PROJECT.value, name: 'Search', members: { create: { userId: inside.id.value, role: 'VIEWER' } } } });

      expect(await names('searchable')).toEqual(['Searchable Outside']);
      await client.project.delete({ where: { id: PROJECT.value } });
    });

    it('leaves out unverified addresses only when asked to', async () => {
      await repo.save(createTestUser({ email: Email.create('unproven@example.com'), displayName: 'Provable One' }).with({ emailVerified: false }));
      await repo.save(createTestUser({ email: Email.create('proven@example.com'), displayName: 'Provable Two' }).with({ emailVerified: true }));

      expect(await names('provable', true)).toEqual(['Provable Two']);
      expect(await names('provable', false)).toEqual(['Provable One', 'Provable Two']);
    });

    it('finds ten at most', async () => {
      for (let index = 0; index < 11; index += 1) {
        await repo.save(createTestUser({ email: Email.create(`many-${index}@example.com`), displayName: `Many ${index}` }));
      }
      expect(await names('many')).toHaveLength(10);
    });
  });

  describe('saveChanges', () => {
    it('keeps what was changed since the user was loaded', async () => {
      const loaded = await storedUser(true);
      expect(await repo.saveChanges(loaded, withFields(loaded, { isAdmin: false }))).toBe(true);
      expect(await repo.saveChanges(loaded, withFields(loaded, { passwordHash: 'new-hash' }))).toBe(true);

      expect(await repo.saveChanges(loaded, withFields(loaded, { displayName: 'Renamed' }))).toBe(true);

      expect(await repo.findById(loaded.id)).toMatchObject({
        displayName: 'Renamed', passwordHash: 'new-hash', isAdmin: false,
      });
    });

    it('refuses a password that replaces another one than the loaded', async () => {
      const loaded = await storedUser(false);
      expect(await repo.saveChanges(loaded, withFields(loaded, { passwordHash: 'reset-hash' }))).toBe(true);

      expect(await repo.saveChanges(loaded, withFields(loaded, { passwordHash: 'late-hash' }))).toBe(false);

      expect(await repo.findById(loaded.id)).toMatchObject({ passwordHash: 'reset-hash' });
    });

    it('refuses a change that was allowed by a password which is no longer the stored one', async () => {
      const loaded = await storedUser(false);
      expect(await repo.saveChanges(loaded, withFields(loaded, { displayName: 'First' }), { samePassword: true })).toBe(true);
      await repo.saveChanges(loaded, withFields(loaded, { passwordHash: 'reset-hash' }));

      expect(await repo.saveChanges(loaded, withFields(loaded, { displayName: 'Second' }), { samePassword: true })).toBe(false);

      expect(await repo.findById(loaded.id)).toMatchObject({ displayName: 'First' });
    });

    it('does not bring back a user who was removed', async () => {
      const loaded = await storedUser(false);
      await repo.delete(loaded.id);

      expect(await repo.saveChanges(loaded, withFields(loaded, { displayName: 'Back' }))).toBe(false);

      expect(await repo.findById(loaded.id)).toBeNull();
    });

    it('touches no other user and accepts an update that changes nothing', async () => {
      const loaded = await storedUser(false);
      const other = createTestUser({ email: Email.create('somebody-else@example.com') });
      await repo.save(other);

      expect(await repo.saveChanges(loaded, loaded)).toBe(true);
      expect(await repo.saveChanges(loaded, withFields(loaded, { displayName: 'Renamed' }))).toBe(true);

      expect(await repo.findById(other.id)).toMatchObject({ displayName: other.displayName });
    });
  });
});
