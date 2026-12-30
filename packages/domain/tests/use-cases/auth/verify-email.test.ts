import { VerifyEmailUseCase } from '../../../src/use-cases/auth/verify-email';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { InMemoryEmailVerificationTokenRepository } from '../../ports/auth-tokens/in-memory-email-verification-token.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { EmailVerificationToken } from '../../../src/entities/email-verification-token';
import { EmailVerificationTokenId } from '../../../src/value-objects/ids/email-verification-token-id';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { InvalidTokenError } from '../../../src/errors/auth/invalid-token';
import { InvalidPasswordError } from '../../../src/errors/auth/invalid-password';
import { InMemoryAuthAttemptTelemetryRepository } from '../../ports/admin/in-memory-auth-attempt-telemetry.repository';
import type { PasswordHasher } from '../../../src/services/password-hasher';
import type { TokenGenerator } from '../../../src/services/token-generator';
import { randomUUID } from 'crypto';

const PASSWORD = 'ChosenP@ssw0rd1!';
const CONTEXT = { ipAddress: '203.0.113.7', userAgent: 'jest' };
const WINDOW_MS = 3_600_000;
const RAW_TOKEN = 'verify-raw-token';
const HASHED_TOKEN = `hashed:${RAW_TOKEN}`;
const tokenGenerator: TokenGenerator = {
  generatePasswordResetToken: jest.fn(),
  generateInvitationToken: jest.fn(),
  generateEmailVerificationToken: jest.fn(),
  hashToken: (t) => `hashed:${t}`,
};

const passwordHasher: PasswordHasher = {
  hash: async (password) => `hash of ${password}`,
  verify: async (hash, password) => hash === `hash of ${password}`,
};

function makeUser(emailVerified = false): User {
  return new User(
    UserId.create(randomUUID()),
    Email.create('user@example.com'),
    'Test User',
    `hash of ${PASSWORD}`,
    [],
    null,
    null,
    false,
    new Timestamps(),
    emailVerified,
    'SELF_REGISTERED',
  );
}

/** An unused token of a person that is valid for a day. */
const tokenFor = (owner: User, hash: string) => new EmailVerificationToken(
  EmailVerificationTokenId.create(randomUUID()), owner.id, hash, new Date(Date.now() + 86_400_000), null, new Date(),
);

describe('VerifyEmailUseCase', () => {
  let userRepo: InMemoryUserRepository;
  let tokenRepo: InMemoryEmailVerificationTokenRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let failedSignIns: InMemoryAuthAttemptTelemetryRepository;
  let logger: { warn: jest.Mock };
  let useCase: VerifyEmailUseCase;
  let user: User;

  beforeEach(() => {
    userRepo = new InMemoryUserRepository();
    tokenRepo = new InMemoryEmailVerificationTokenRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    failedSignIns = new InMemoryAuthAttemptTelemetryRepository();
    logger = { warn: jest.fn() };
    useCase = new VerifyEmailUseCase({
      users: userRepo, tokens: tokenRepo, auditLog: auditLogRepo, failedSignIns, tokenGenerator, passwordHasher, logger,
    });
    user = makeUser(false);
  });

  const verify = (token = RAW_TOKEN, password = PASSWORD) =>
    useCase.execute({ token, password, context: CONTEXT, windowSizeMs: WINDOW_MS });

  async function auditActions(): Promise<string[]> {
    const logs = await auditLogRepo.findAll();
    return logs.map(({ action }) => action);
  }

  test('gives what a session needs, and records the sign-in with its origin', async () => {
    await userRepo.save(user);
    await tokenRepo.save(tokenFor(user, HASHED_TOKEN));

    expect(await verify()).toEqual({
      success: true,
      value: { userId: user.id.value, emailVerified: true, isAdmin: false, passwordHash: user.passwordHash },
    });

    expect(await auditActions()).toEqual(['auth.email_verified', 'auth.signed_in']);
    const logs = await auditLogRepo.findAll();
    const signedIn = logs.find(({ action }) => action === 'auth.signed_in');
    expect(signedIn).toMatchObject({ userId: user.id, resourceType: 'User', resourceId: user.id.value, metadata: { origin: CONTEXT } });
    expect(await failedSignIns.findAll()).toHaveLength(0);
  });

  describe('with a wrong password', () => {
    beforeEach(async () => {
      await userRepo.save(user);
      await tokenRepo.save(tokenFor(user, HASHED_TOKEN));
    });

    test('changes nothing, counts as a failed sign-in, and the link still works', async () => {
      expect(await verify(RAW_TOKEN, 'wrong')).toEqual({ success: false, error: expect.any(InvalidPasswordError) });

      expect(await userRepo.findById(user.id)).toEqual(user);
      expect(await auditActions()).toEqual([]);
      expect(await failedSignIns.findAll()).toEqual([
        expect.objectContaining({ identifier: 'user@example.com', eventType: 'failed_sign_in', ipAddress: CONTEXT.ipAddress }),
      ]);
      expect(await verify()).toMatchObject({ success: true });
    });

    test('answers the same when that cannot be recorded, and logs it', async () => {
      const failure = new Error('no database');
      jest.spyOn(failedSignIns, 'record').mockRejectedValue(failure);

      expect(await verify(RAW_TOKEN, 'wrong')).toMatchObject({ success: false, error: expect.any(InvalidPasswordError) });

      expect(logger.warn).toHaveBeenCalledWith(expect.any(String), { error: failure });
    });

    test('says nothing about the password when the link is not good', async () => {
      expect(await verify('unknown-raw', 'wrong')).toMatchObject({ success: false, error: expect.any(InvalidTokenError) });
      expect(await failedSignIns.findAll()).toHaveLength(0);
    });
  });

  test('refuses an account without a password', async () => {
    await userRepo.save(new User(user.id, user.email, user.displayName, null, [], 'saml-subject', null));
    await tokenRepo.save(tokenFor(user, HASHED_TOKEN));

    expect(await verify()).toMatchObject({ success: false, error: expect.any(InvalidPasswordError) });
  });

  test('does not touch an account whose password was reset while this one was checked', async () => {
    await userRepo.save(user);
    await tokenRepo.save(tokenFor(user, HASHED_TOKEN));
    const reset = user.with({ passwordHash: 'hash of another', emailVerified: true });
    jest.spyOn(passwordHasher, 'verify').mockImplementationOnce(async () => {
      await userRepo.save(reset);
      return true;
    });

    expect(await verify()).toMatchObject({ success: false, error: expect.any(InvalidTokenError) });

    expect(await userRepo.findById(user.id)).toEqual(reset);
    expect(await auditActions()).toEqual([]);
  });

  test('returns InvalidTokenError when token not found', async () => {
    const result = await verify('unknown-raw');

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
  });

  test('returns InvalidTokenError when token is expired', async () => {
    await userRepo.save(user);
    const token = new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      user.id,
      HASHED_TOKEN,
      new Date(Date.now() - 1000),
      null,
      new Date(),
    );
    await tokenRepo.save(token);

    const result = await verify();

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
  });

  test('returns InvalidTokenError when token already used', async () => {
    await userRepo.save(user);
    const token = new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      user.id,
      HASHED_TOKEN,
      new Date(Date.now() + 86_400_000),
      new Date(),
      new Date(),
    );
    await tokenRepo.save(token);

    const result = await verify();

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
  });

  test('success: the link works once, user emailVerified set true, audit log written', async () => {
    await userRepo.save(user);
    const token = new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      user.id,
      HASHED_TOKEN,
      new Date(Date.now() + 86_400_000),
      null,
      new Date(),
    );
    await tokenRepo.save(token);

    const result = await verify();

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.value.userId).toBe(user.id.value);

      const updatedUser = await userRepo.findById(user.id);
      expect(updatedUser?.emailVerified).toBe(true);

      expect(await verify()).toMatchObject({ success: false, error: expect.any(InvalidTokenError) });

      const logs = await auditLogRepo.findAll();
      expect(logs.some((l) => l.action === 'auth.email_verified')).toBe(true);
    }
  });

  describe('with several links in the mailbox', () => {
    test('one of them uses up the others of the same person, and nobody else\'s', async () => {
      const somebodyElse = makeUser(false).with({ email: Email.create('else@example.com') });
      await userRepo.save(user);
      await userRepo.save(somebodyElse);
      await tokenRepo.save(tokenFor(user, HASHED_TOKEN));
      await tokenRepo.save(tokenFor(user, 'hashed:later'));
      await tokenRepo.save(tokenFor(somebodyElse, 'hashed:else'));

      expect(await verify()).toMatchObject({ success: true });

      expect(await tokenRepo.findByTokenHash('hashed:later')).toBeNull();
      expect(await tokenRepo.findByTokenHash('hashed:else')).not.toBeNull();
    });

    test('the link still works after the address could not be marked verified', async () => {
      await userRepo.save(user);
      await tokenRepo.save(tokenFor(user, HASHED_TOKEN));
      jest.spyOn(userRepo, 'saveChanges').mockRejectedValueOnce(new Error('no database'));

      await expect(verify()).rejects.toThrow('no database');

      expect(await verify()).toMatchObject({ success: true });
    });

    test('refuses the link when the account was changed in between', async () => {
      await userRepo.save(user);
      await tokenRepo.save(tokenFor(user, HASHED_TOKEN));
      jest.spyOn(userRepo, 'saveChanges').mockResolvedValueOnce(false);

      expect(await verify()).toMatchObject({ success: false, error: expect.any(InvalidTokenError) });
      expect(await auditLogRepo.findAll()).toHaveLength(0);
    });

    test('accepts a link for an address that was verified in another way, without recording it again', async () => {
      const verified = user.with({ emailVerified: true });
      await userRepo.save(verified);
      await tokenRepo.save(tokenFor(verified, HASHED_TOKEN));

      expect(await verify()).toMatchObject({ success: true });

      expect(await auditActions()).toEqual(['auth.signed_in']);
      expect(await tokenRepo.findByTokenHash(HASHED_TOKEN)).toBeNull();
    });
  });

  test('returns InvalidTokenError when the token names an account that no longer exists', async () => {
    const token = new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      user.id,
      HASHED_TOKEN,
      new Date(Date.now() + 86_400_000),
      null,
      new Date(),
    );
    await tokenRepo.save(token);

    const result = await verify();

    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
    const untouched = await tokenRepo.findByTokenHash(HASHED_TOKEN);
    expect(untouched?.usedAt).toBeNull();
    expect(await auditLogRepo.findAll()).toHaveLength(0);
  });
});
