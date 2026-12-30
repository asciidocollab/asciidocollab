import { PrismaClient } from '@prisma/client';
import { DuplicateEmailError, Email, EmailChangeToken, EmailChangeTokenId, User, UserId } from '@asciidocollab/domain';
import { PrismaEmailChangeTokenRepository } from '../../../src/persistence/auth-tokens/prisma-email-change-token.repository';
import { PrismaUserRepository } from '../../../src/persistence/user/prisma-user.repository';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';
import { createTestUser } from '../../helpers/test-data';
import { waitForBlockedStatements } from '../../helpers/blocked-statements';
import { randomUUID } from 'crypto';

/** One hour, the production lifetime of an email-change token. */
const HOUR_MS = 3_600_000;

function makeToken(
  userId: UserId,
  overrides?: {
    id?: string;
    tokenHash?: string;
    pendingEmail?: string;
    expiresAt?: Date;
    usedAt?: Date | null;
    createdAt?: Date;
  },
): EmailChangeToken {
  return new EmailChangeToken(
    EmailChangeTokenId.create(overrides?.id ?? randomUUID()),
    userId,
    overrides?.tokenHash ?? `hash-${randomUUID()}`,
    overrides?.pendingEmail ?? `pending-${randomUUID()}@example.com`,
    overrides?.expiresAt ?? new Date(Date.now() + HOUR_MS),
    overrides?.usedAt ?? null,
    overrides?.createdAt ?? new Date(),
  );
}

describe('PrismaEmailChangeTokenRepository', () => {
  let container: TestContainer;
  let client: PrismaClient;
  let repo: PrismaEmailChangeTokenRepository;
  let userRepo: PrismaUserRepository;

  async function saveUser(): Promise<User> {
    const user = createTestUser({ email: Email.create(`change-${randomUUID()}@example.com`) });
    await userRepo.save(user);
    return user;
  }

  /** Stores a user with one pending change and returns both, with the user as it becomes. */
  async function pendingChange(tokenHash: string) {
    const user = await saveUser();
    const token = makeToken(user.id, { tokenHash, pendingEmail: `target-${randomUUID()}@example.com` });
    await repo.save(token);
    return { user, token, updated: user.with({ email: Email.create(token.pendingEmail), emailVerified: true }) };
  }

  /** Stores a password-reset link of a user that is valid for an hour. */
  async function saveResetLink(userId: UserId) {
    await client.passwordResetToken.create({
      data: { userId: userId.value, tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 3_600_000) },
    });
  }

  async function linksOf(userId: UserId) {
    return client.passwordResetToken.count({ where: { userId: userId.value } });
  }

  beforeAll(async () => {
    container = await startTestContainer();
    client = container.client;
    repo = new PrismaEmailChangeTokenRepository(client);
    userRepo = new PrismaUserRepository(client);
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  beforeEach(async () => {
    await client.emailChangeToken.deleteMany();
    await client.user.deleteMany();
  });

  describe('save', () => {
    it('persists every field of a new token', async () => {
      const user = await saveUser();
      const expiresAt = new Date(Date.now() + HOUR_MS);
      const createdAt = new Date(Date.now() - 5000);
      const token = makeToken(user.id, {
        tokenHash: 'hash-persisted',
        pendingEmail: 'new-address@example.com',
        expiresAt,
        createdAt,
      });

      await repo.save(token);

      const row = await client.emailChangeToken.findUniqueOrThrow({ where: { id: token.id.value } });
      expect(row.userId).toBe(user.id.value);
      expect(row.tokenHash).toBe('hash-persisted');
      expect(row.pendingEmail).toBe('new-address@example.com');
      expect(row.expiresAt.getTime()).toBe(expiresAt.getTime());
      expect(row.createdAt.getTime()).toBe(createdAt.getTime());
      expect(row.usedAt).toBeNull();
    });

    it('updates the existing row instead of inserting a second one', async () => {
      const user = await saveUser();
      const token = makeToken(user.id, { tokenHash: 'hash-upsert', pendingEmail: 'first@example.com' });
      await repo.save(token);

      const usedAt = new Date(Date.now() - 1000);
      await repo.save(
        new EmailChangeToken(
          token.id,
          token.userId,
          token.tokenHash,
          'second@example.com',
          token.expiresAt,
          usedAt,
          token.createdAt,
        ),
      );

      const rows = await client.emailChangeToken.findMany();
      expect(rows).toHaveLength(1);
      expect(rows[0].id).toBe(token.id.value);
      expect(rows[0].pendingEmail).toBe('second@example.com');
      expect(rows[0].usedAt?.getTime()).toBe(usedAt.getTime());
    });

    it('rejects a second token that reuses another token\'s hash', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-shared' }));

      await expect(repo.save(makeToken(user.id, { tokenHash: 'hash-shared' }))).rejects.toMatchObject({
        code: 'P2002',
      });
      expect(await client.emailChangeToken.count()).toBe(1);
    });
  });

  describe('findByTokenHash', () => {
    it('maps the stored row onto the domain entity', async () => {
      const user = await saveUser();
      const expiresAt = new Date(Date.now() + HOUR_MS);
      const createdAt = new Date(Date.now() - 60_000);
      const token = makeToken(user.id, {
        tokenHash: 'hash-mapped',
        pendingEmail: 'mapped@example.com',
        expiresAt,
        createdAt,
      });
      await repo.save(token);

      const found = await repo.findByTokenHash('hash-mapped');

      expect(found).toBeInstanceOf(EmailChangeToken);
      expect(found?.id.value).toBe(token.id.value);
      expect(found?.userId.value).toBe(user.id.value);
      expect(found?.tokenHash).toBe('hash-mapped');
      expect(found?.pendingEmail).toBe('mapped@example.com');
      expect(found?.expiresAt.getTime()).toBe(expiresAt.getTime());
      expect(found?.createdAt.getTime()).toBe(createdAt.getTime());
      expect(found?.usedAt).toBeNull();
      expect(found?.isValid).toBe(true);
    });

    it('returns null when no token carries that hash', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-present' }));

      expect(await repo.findByTokenHash('hash-absent')).toBeNull();
    });

    it('returns the token carrying the hash, not another user\'s token', async () => {
      const owner = await saveUser();
      const other = await saveUser();
      const wanted = makeToken(owner.id, { tokenHash: 'hash-wanted', pendingEmail: 'wanted@example.com' });
      await repo.save(wanted);
      await repo.save(makeToken(other.id, { tokenHash: 'hash-unwanted', pendingEmail: 'unwanted@example.com' }));

      const found = await repo.findByTokenHash('hash-wanted');

      expect(found?.id.value).toBe(wanted.id.value);
      expect(found?.userId.value).toBe(owner.id.value);
      expect(found?.pendingEmail).toBe('wanted@example.com');
    });

    // The hash lookup deliberately applies no validity filter — the caller decides what an expired or
    // already-consumed token means. These two pin that down so a filter cannot be added unnoticed.
    it('returns a token that has already been used', async () => {
      const user = await saveUser();
      const usedAt = new Date(Date.now() - 1000);
      await repo.save(makeToken(user.id, { tokenHash: 'hash-used', usedAt }));

      const found = await repo.findByTokenHash('hash-used');

      expect(found?.usedAt?.getTime()).toBe(usedAt.getTime());
      expect(found?.isUsed).toBe(true);
    });

    it('returns a token that has expired', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-expired', expiresAt: new Date(Date.now() - 1) }));

      const found = await repo.findByTokenHash('hash-expired');

      expect(found).not.toBeNull();
      expect(found?.isExpired).toBe(true);
    });
  });

  describe('findActiveByUserId', () => {
    it('returns the unused, unexpired token for that user', async () => {
      const user = await saveUser();
      const token = makeToken(user.id, { tokenHash: 'hash-active', pendingEmail: 'active@example.com' });
      await repo.save(token);

      const found = await repo.findActiveByUserId(user.id);

      expect(found).toBeInstanceOf(EmailChangeToken);
      expect(found?.id.value).toBe(token.id.value);
      expect(found?.pendingEmail).toBe('active@example.com');
      expect(found?.isValid).toBe(true);
    });

    it('ignores used and expired tokens and returns the active one', async () => {
      const user = await saveUser();
      const now = Date.now();
      const active = makeToken(user.id, { tokenHash: 'hash-active' });
      await repo.save(makeToken(user.id, { tokenHash: 'hash-used', usedAt: new Date(now - 1000) }));
      await repo.save(makeToken(user.id, { tokenHash: 'hash-expired', expiresAt: new Date(now - 1) }));
      await repo.save(active);

      const found = await repo.findActiveByUserId(user.id);

      expect(found?.id.value).toBe(active.id.value);
      expect(found?.tokenHash).toBe('hash-active');
    });

    it('returns null when the user\'s only token has been used', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-used', usedAt: new Date(Date.now() - 1000) }));

      expect(await repo.findActiveByUserId(user.id)).toBeNull();
    });

    it('still returns a token that expires shortly in the future', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-nearly-due', expiresAt: new Date(Date.now() + 30_000) }));

      const found = await repo.findActiveByUserId(user.id);

      expect(found?.tokenHash).toBe('hash-nearly-due');
    });

    it('returns null for a token that expired a millisecond ago', async () => {
      const user = await saveUser();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-just-expired', expiresAt: new Date(Date.now() - 1) }));

      expect(await repo.findActiveByUserId(user.id)).toBeNull();
      // Filtered out, not cleaned up.
      expect(await client.emailChangeToken.count()).toBe(1);
    });

    it('does not return another user\'s active token', async () => {
      const owner = await saveUser();
      const other = await saveUser();
      await repo.save(makeToken(other.id, { tokenHash: 'hash-theirs' }));

      expect(await repo.findActiveByUserId(owner.id)).toBeNull();
    });

    it('returns null for a user with no tokens at all', async () => {
      const user = await saveUser();

      expect(await repo.findActiveByUserId(user.id)).toBeNull();
    });
  });

  describe('confirm', () => {
    it('stores the address, stamps the given token and leaves the others untouched', async () => {
      const { user, token: target, updated } = await pendingChange('hash-target');
      const bystander = makeToken(user.id, { tokenHash: 'hash-bystander' });
      await repo.save(bystander);
      const usedAt = new Date(Date.now() - 1234);

      expect(await repo.confirm(target, usedAt, user, updated)).toBe(true);

      const targetRow = await client.emailChangeToken.findUniqueOrThrow({ where: { id: target.id.value } });
      const bystanderRow = await client.emailChangeToken.findUniqueOrThrow({ where: { id: bystander.id.value } });
      expect(targetRow.usedAt?.getTime()).toBe(usedAt.getTime());
      expect(targetRow.pendingEmail).toBe(target.pendingEmail);
      expect(targetRow.expiresAt.getTime()).toBe(target.expiresAt.getTime());
      expect(bystanderRow.usedAt).toBeNull();
      expect(await userRepo.findById(user.id)).toMatchObject({ email: updated.email, emailVerified: true });
    });

    describe('the password-reset links', () => {
      it('end with the old address, and those of others stay', async () => {
        const { user, token, updated } = await pendingChange('hash-resets');
        const other = await saveUser();
        await saveResetLink(user.id);
        await saveResetLink(other.id);

        expect(await repo.confirm(token, new Date(), user, updated)).toBe(true);

        expect(await linksOf(user.id)).toBe(0);
        expect(await linksOf(other.id)).toBe(1);
      });

      it('stay when the address is not stored', async () => {
        const { user, token, updated } = await pendingChange('hash-resets-kept');
        await saveResetLink(user.id);
        await userRepo.saveChanges(user, user.with({ passwordHash: 'another' }));

        expect(await repo.confirm(token, new Date(), user, updated)).toBe(false);

        expect(await linksOf(user.id)).toBe(1);
      });

      it('that cannot be ended keep the old address and the link for the new one', async () => {
        const { user, token, updated } = await pendingChange('hash-resets-stuck');
        await saveResetLink(user.id);
        await client.$executeRawUnsafe(
          "CREATE FUNCTION refuse_deletion() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'cannot delete'; END $$",
        );
        await client.$executeRawUnsafe(
          'CREATE TRIGGER refuse_deletion BEFORE DELETE ON "PasswordResetToken" FOR EACH ROW EXECUTE FUNCTION refuse_deletion()',
        );
        try {
          await expect(repo.confirm(token, new Date(), user, updated)).rejects.toThrow('cannot delete');
        } finally {
          await client.$executeRawUnsafe('DROP FUNCTION refuse_deletion() CASCADE');
        }

        expect(await userRepo.findById(user.id)).toMatchObject({ email: user.email });
        expect(await repo.findByTokenHash('hash-resets-stuck')).toMatchObject({ isUsed: false });
        expect(await repo.confirm(token, new Date(), user, updated)).toBe(true);
      });
    });

    it('takes the token out of the active lookup', async () => {
      const { user, token, updated } = await pendingChange('hash-consumed');
      expect(await repo.findActiveByUserId(user.id)).not.toBeNull();

      await repo.confirm(token, new Date(), user, updated);

      expect(await repo.findActiveByUserId(user.id)).toBeNull();
      // The row survives consumption; only the active lookup stops seeing it.
      expect(await repo.findByTokenHash('hash-consumed')).not.toBeNull();
    });

    it('stores nothing for a token that was deleted since it was read', async () => {
      const { user, token, updated } = await pendingChange('hash-deleted');
      await repo.deleteByUserId(user.id);

      expect(await repo.confirm(token, new Date(), user, updated)).toBe(false);

      expect(await userRepo.findById(user.id)).toMatchObject({ email: user.email });
    });

    it('stores nothing for a token that was used since it was read', async () => {
      const { user, token, updated } = await pendingChange('hash-twice');
      const usedAt = new Date(Date.now() - 1234);
      await client.emailChangeToken.update({ where: { id: token.id.value }, data: { usedAt } });

      expect(await repo.confirm(token, new Date(), user, updated)).toBe(false);

      expect(await repo.findByTokenHash('hash-twice')).toMatchObject({ usedAt });
      expect(await userRepo.findById(user.id)).toMatchObject({ email: user.email });
    });

    it('keeps the token when the account was changed since it was read', async () => {
      const { user, token, updated } = await pendingChange('hash-kept');
      const elsewhere = Email.create(`elsewhere-${randomUUID()}@example.com`);
      await userRepo.saveChanges(user, user.with({ email: elsewhere }));

      expect(await repo.confirm(token, new Date(), user, updated)).toBe(false);

      expect(await repo.findByTokenHash('hash-kept')).toMatchObject({ isUsed: false });
      expect(await userRepo.findById(user.id)).toMatchObject({ email: elsewhere });
    });

    it('stores nothing when the password was changed since it was read', async () => {
      const { user, token, updated } = await pendingChange('hash-new-password');
      await userRepo.saveChanges(user, user.with({ passwordHash: 'another-hash' }));

      expect(await repo.confirm(token, new Date(), user, updated)).toBe(false);

      expect(await userRepo.findById(user.id)).toMatchObject({ email: user.email });
    });

    it('keeps the token when the address belongs to somebody else by now', async () => {
      const { user, token, updated } = await pendingChange('hash-taken');
      await userRepo.save(createTestUser({ email: updated.email }));

      await expect(repo.confirm(token, new Date(), user, updated)).rejects.toBeInstanceOf(DuplicateEmailError);

      expect(await repo.findByTokenHash('hash-taken')).toMatchObject({ isUsed: false });
    });

    it('passes any other failure of the database on', async () => {
      const { user, token, updated } = await pendingChange('hash-broken');
      jest.spyOn(client, '$transaction').mockRejectedValueOnce(new Error('connection lost'));

      await expect(repo.confirm(token, new Date(), user, updated)).rejects.toThrow('connection lost');
    });

    it('makes a deletion at the same time wait, so no address is stored after the deletion', async () => {
      const { user, token, updated } = await pendingChange('hash-race');
      const order: string[] = [];
      let deletion: Promise<unknown> = Promise.resolve();
      // The row of the user is held, so the confirmation stops between using the token and storing the address.
      await client.$transaction(async (transaction) => {
        await transaction.$queryRaw`SELECT 1 FROM "User" WHERE "id" = ${user.id.value}::uuid FOR UPDATE`;
        const confirmation = repo.confirm(token, new Date(), user, updated).then((stored) => order.push(`confirmed ${stored}`));
        await waitForBlockedStatements(client, 1);
        deletion = Promise.all([confirmation, repo.deleteByUserId(user.id).then(() => order.push('deleted'))]);
        await waitForBlockedStatements(client, 2);
        expect(order).toEqual([]);
      });
      await deletion;

      expect(order).toEqual(['confirmed true', 'deleted']);
    });
  });

  describe('deleteByUserId', () => {
    it('removes every token of that user, whatever its state', async () => {
      const user = await saveUser();
      const now = Date.now();
      await repo.save(makeToken(user.id, { tokenHash: 'hash-active' }));
      await repo.save(makeToken(user.id, { tokenHash: 'hash-used', usedAt: new Date(now - 1000) }));
      await repo.save(makeToken(user.id, { tokenHash: 'hash-expired', expiresAt: new Date(now - 1) }));

      await repo.deleteByUserId(user.id);

      expect(await client.emailChangeToken.count()).toBe(0);
    });

    it('leaves another user\'s tokens in place', async () => {
      const owner = await saveUser();
      const other = await saveUser();
      await repo.save(makeToken(owner.id, { tokenHash: 'hash-mine' }));
      const theirs = makeToken(other.id, { tokenHash: 'hash-theirs' });
      await repo.save(theirs);

      await repo.deleteByUserId(owner.id);

      const remaining = await client.emailChangeToken.findMany();
      expect(remaining).toHaveLength(1);
      expect(remaining[0].id).toBe(theirs.id.value);
    });

    it('is a no-op for a user with no tokens', async () => {
      const owner = await saveUser();
      const other = await saveUser();
      await repo.save(makeToken(other.id, { tokenHash: 'hash-theirs' }));

      await expect(repo.deleteByUserId(owner.id)).resolves.toBeUndefined();
      expect(await client.emailChangeToken.count()).toBe(1);
    });
  });
});
