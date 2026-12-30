import { ConfirmEmailChangeUseCase } from '../../../src/use-cases/auth/confirm-email-change';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { EmailChangeTokenId } from '../../../src/value-objects/ids/email-change-token-id';
import { InMemoryEmailChangeTokenRepository } from '../../ports/auth-tokens/in-memory-email-change-token.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { InMemoryAuthAttemptTelemetryRepository } from '../../ports/admin/in-memory-auth-attempt-telemetry.repository';
import { InMemoryPasswordResetTokenRepository } from '../../ports/auth-tokens/in-memory-password-reset-token.repository';
import { PasswordResetToken } from '../../../src/entities/password-reset-token';
import { PasswordResetTokenId } from '../../../src/value-objects/ids/password-reset-token-id';
import { InvalidPasswordError } from '../../../src/errors/auth/invalid-password';
import { DuplicateEmailError } from '../../../src/errors/auth/duplicate-email';
import type { EmailChangeNotifier } from '../../../src/services/email-change-notifier';
import type { PasswordHasher } from '../../../src/services/password-hasher';
import { UserRepository } from '../../../src/ports/user/user.repository';
import { TokenGenerator } from '../../../src/services/token-generator';

const PASSWORD = 'CurrentP@ssw0rd1!';
const CONTEXT = { ipAddress: '203.0.113.7', userAgent: 'jest' };
const passwordHasher: PasswordHasher = {
  hash: async (password) => `hash of ${password}`,
  verify: async (hash, password) => hash === `hash of ${password}`,
};

const USER_ID = UserId.create('550e8400-e29b-41d4-a716-446655440000');

function createTestUser(): User {
  return new User(
    USER_ID,
    Email.create('old@example.com'),
    'Test User',
    `hash of ${PASSWORD}`,
    [],
    null,
    null,
    false,
    new Timestamps(),
  );
}

function makeTokenGenerator(rawToken = 'raw-token'): TokenGenerator {
  return {
    generatePasswordResetToken: jest.fn(),
    hashToken: jest.fn().mockReturnValue(`hashed-${rawToken}`),
    // Unused by this use case, but part of the port: a fake that omits them is not the collaborator
    // the production code is handed.
    generateInvitationToken: jest.fn(),
    generateEmailVerificationToken: jest.fn(),
  };
}

function createValidToken(tokenHash = 'hashed-raw-token'): EmailChangeToken {
  return new EmailChangeToken(
    EmailChangeTokenId.create('550e8400-e29b-41d4-a716-446655440001'),
    USER_ID,
    tokenHash,
    'new@example.com',
    new Date(Date.now() + 3_600_000),
    null,
  );
}

/** A password-reset link of the user that is valid for an hour. */
const resetLink = () => new PasswordResetToken(
  PasswordResetTokenId.create('550e8400-e29b-41d4-a716-446655440003'), USER_ID, 'reset-hash', new Date(Date.now() + 3_600_000), null,
);

describe('ConfirmEmailChangeUseCase', () => {
  let passwordResets: InMemoryPasswordResetTokenRepository;
  let notifier: jest.Mocked<EmailChangeNotifier>;
  let failedSignIns: InMemoryAuthAttemptTelemetryRepository;
  let tokenRepo: InMemoryEmailChangeTokenRepository;
  let auditRepo: InMemoryAuditLogRepository;
  let userRepo: UserRepository;
  let tokenGenerator: TokenGenerator;
  let useCase: ConfirmEmailChangeUseCase;

  beforeEach(() => {
    auditRepo = new InMemoryAuditLogRepository();
    const testUser = createTestUser();
    userRepo = {
      findById: jest.fn().mockResolvedValue(testUser),
      findByEmail: jest.fn(),
      saveChanges: jest.fn().mockResolvedValue(true),
      hasAny: jest.fn(),
    } as unknown as UserRepository;
    passwordResets = new InMemoryPasswordResetTokenRepository(userRepo);
    tokenRepo = new InMemoryEmailChangeTokenRepository(userRepo, passwordResets);
    tokenGenerator = makeTokenGenerator('raw-token');
    notifier = { sendConfirmationEmail: jest.fn(), sendChangeRequestedNotice: jest.fn(), sendChangedNotice: jest.fn() };
    failedSignIns = new InMemoryAuthAttemptTelemetryRepository();
    useCase = new ConfirmEmailChangeUseCase({
      users: userRepo, tokens: tokenRepo, auditLog: auditRepo, failedSignIns, tokenGenerator, passwordHasher, notifier,
    });
  });

  const confirm = (token = 'raw-token', password = PASSWORD) =>
    useCase.execute({ token, password, context: CONTEXT, windowSizeMs: 3_600_000 });

  test('a wrong password changes nothing, counts as a failed sign-in, and the link still works', async () => {
    await tokenRepo.save(createValidToken());
    await passwordResets.save(resetLink());

    expect(await confirm('raw-token', 'wrong')).toEqual({ success: false, error: expect.any(InvalidPasswordError) });

    expect(userRepo.saveChanges).not.toHaveBeenCalled();
    expect(await passwordResets.findByTokenHash('reset-hash')).not.toBeNull();
    expect(await auditRepo.findAll()).toHaveLength(0);
    expect(await failedSignIns.findAll()).toEqual([
      expect.objectContaining({ identifier: 'old@example.com', eventType: 'failed_sign_in', ipAddress: CONTEXT.ipAddress }),
    ]);
    expect(await confirm()).toMatchObject({ success: true });
  });

  test('tells the old address once the new one is stored', async () => {
    await tokenRepo.save(createValidToken());
    await confirm('raw-token', 'wrong');
    expect(notifier.sendChangedNotice).not.toHaveBeenCalled();

    await confirm();

    expect(notifier.sendChangedNotice.mock.calls).toEqual([['old@example.com']]);
  });

  test('has changed the address also when the old one cannot be told', async () => {
    await tokenRepo.save(createValidToken());
    notifier.sendChangedNotice.mockRejectedValue(new Error('SMTP down'));

    expect(await confirm()).toMatchObject({ success: true });
  });

  test('refuses clearly when somebody else has the address by now, and tells nobody', async () => {
    await tokenRepo.save(createValidToken());
    jest.spyOn(tokenRepo, 'confirm').mockRejectedValue(new DuplicateEmailError('new@example.com'));

    expect(await confirm()).toEqual({ success: false, error: expect.any(DuplicateEmailError) });

    expect(notifier.sendChangedNotice).not.toHaveBeenCalled();
    expect(await auditRepo.findAll()).toHaveLength(0);
  });

  test('passes any other failure on', async () => {
    await tokenRepo.save(createValidToken());
    jest.spyOn(tokenRepo, 'confirm').mockRejectedValue(new Error('database down'));

    await expect(confirm()).rejects.toThrow('database down');
  });

  test('says nothing about the password when the link is not good', async () => {
    expect(await confirm('raw-token', 'wrong')).toMatchObject({ success: false, error: { name: 'InvalidTokenError' } });
    expect(await failedSignIns.findAll()).toHaveLength(0);
  });

  test('stores the address only while the password is the one that was checked', async () => {
    await tokenRepo.save(createValidToken());

    await confirm();

    expect(userRepo.saveChanges).toHaveBeenCalledWith(expect.any(User), expect.any(User), { samePassword: true });
  });

  test('ends the password-reset links, which were sent to the old address', async () => {
    await tokenRepo.save(createValidToken());
    await passwordResets.save(resetLink());

    expect(await confirm()).toMatchObject({ success: true });

    expect(await passwordResets.findByTokenHash('reset-hash')).toBeNull();
  });

  test('ends a password-reset link that was asked for while the address was being stored', async () => {
    await tokenRepo.save(createValidToken());
    jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
      await passwordResets.save(resetLink());
      return true;
    });

    expect(await confirm()).toMatchObject({ success: true });

    expect(await passwordResets.findByTokenHash('reset-hash')).toBeNull();
  });

  test('keeps the password-reset links when the address is not stored', async () => {
    await tokenRepo.save(createValidToken());
    await passwordResets.save(resetLink());
    jest.mocked(userRepo.saveChanges).mockResolvedValueOnce(false);

    expect(await confirm()).toMatchObject({ success: false });

    expect(await passwordResets.findByTokenHash('reset-hash')).not.toBeNull();
  });

  test('happy path updates user email to pendingEmail and marks token used', async () => {
    const token = createValidToken('hashed-raw-token');
    await tokenRepo.save(token);

    const result = await confirm('raw-token');
    expect(result.success).toBe(true);

    const markedToken = await tokenRepo.findByTokenHash('hashed-raw-token');
    expect(markedToken?.isUsed).toBe(true);

    const savedUser = (userRepo.saveChanges as jest.Mock).mock.calls[0][1] as User;
    expect(savedUser.email.value).toBe('new@example.com');
  });

  test('marks the new address verified, as the link was sent to it', async () => {
    (userRepo.findById as jest.Mock).mockResolvedValue(createTestUser().with({ emailVerified: false }));
    await tokenRepo.save(createValidToken('hashed-raw-token'));

    expect(await confirm('raw-token')).toMatchObject({ success: true });

    expect(userRepo.saveChanges).toHaveBeenCalledWith(
      expect.objectContaining({ emailVerified: false }),
      expect.objectContaining({ emailVerified: true }),
      expect.anything(),
    );
  });

  test('refuses the link, and keeps it, when the account was changed in between', async () => {
    jest.mocked(userRepo.saveChanges).mockResolvedValueOnce(false);
    await tokenRepo.save(createValidToken('hashed-raw-token'));

    expect(await confirm('raw-token')).toMatchObject({ success: false, error: { name: 'InvalidTokenError' } });

    expect(await tokenRepo.findByTokenHash('hashed-raw-token')).toMatchObject({ isUsed: false });
    expect(await auditRepo.findAll()).toHaveLength(0);
  });

  test.each<[string, (token: EmailChangeToken) => Promise<void>]>([
    ['deleted', async (token) => tokenRepo.deleteByUserId(token.userId)],
    ['used', async (token) => tokenRepo.save(
      new EmailChangeToken(token.id, token.userId, token.tokenHash, token.pendingEmail, token.expiresAt, new Date()),
    )],
  ])('changes nothing when the link was %s after it was read', async (_what, meanwhile) => {
    const token = createValidToken('hashed-raw-token');
    await tokenRepo.save(token);
    jest.mocked(userRepo.findById).mockImplementationOnce(async () => {
      await meanwhile(token);
      return createTestUser();
    });

    expect(await confirm('raw-token')).toMatchObject({ success: false, error: { name: 'InvalidTokenError' } });

    expect(userRepo.saveChanges).not.toHaveBeenCalled();
    expect(await auditRepo.findAll()).toHaveLength(0);
  });

  test('records auth.email_changed with previous and new email metadata on success', async () => {
    const token = createValidToken('hashed-raw-token');
    await tokenRepo.save(token);

    const result = await confirm('raw-token');
    expect(result.success).toBe(true);

    const audits = await auditRepo.findAll();
    expect(audits).toHaveLength(1);
    expect(audits[0].action).toBe('auth.email_changed');
    expect(audits[0].userId?.value).toBe(USER_ID.value);
    expect(audits[0].resourceType).toBe('User');
    expect(audits[0].resourceId).toBe(USER_ID.value);
    expect(audits[0].metadata.previousEmail).toBe('old@example.com');
    expect(audits[0].metadata.newEmail).toBe('new@example.com');
    expect(audits[0].metadata.origin).toEqual({ ipAddress: '203.0.113.7', userAgent: 'jest' });
  });

  test('a failed audit write does NOT fail the email change (failure reason is business-only) and is logged', async () => {
    const token = createValidToken('hashed-raw-token');
    await tokenRepo.save(token);
    const throwingAudit = { save: jest.fn().mockRejectedValue(new Error('audit db down')) } as never;
    const logger = { warn: jest.fn() };
    useCase = new ConfirmEmailChangeUseCase({
      users: userRepo, tokens: tokenRepo, auditLog: throwingAudit, failedSignIns, tokenGenerator, passwordHasher, notifier, logger,
    });

    // The email change (the business operation) committed and the single-use token was
    // consumed before the audit write, so an audit-store failure must NOT surface as the
    // result. The change succeeds; only the audit failure is logged.
    const result = await confirm();
    expect(result.success).toBe(true);
    const savedUser = (userRepo.saveChanges as jest.Mock).mock.calls[0][1] as User;
    expect(savedUser.email.value).toBe('new@example.com');
    expect(logger.warn).toHaveBeenCalled();
  });

  test('does not record an audit event on an invalid token', async () => {
    const result = await confirm('nonexistent-token');
    expect(result.success).toBe(false);
    expect(await auditRepo.findAll()).toHaveLength(0);
  });

  test('expired token returns InvalidTokenError', async () => {
    const expiredToken = new EmailChangeToken(
      EmailChangeTokenId.create('550e8400-e29b-41d4-a716-446655440001'),
      USER_ID,
      'hashed-raw-token',
      'new@example.com',
      new Date(Date.now() - 1000),
      null,
    );
    await tokenRepo.save(expiredToken);

    const result = await confirm('raw-token');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.name).toBe('InvalidTokenError');
    }
  });

  test('already-used token returns InvalidTokenError', async () => {
    const usedToken = new EmailChangeToken(
      EmailChangeTokenId.create('550e8400-e29b-41d4-a716-446655440001'),
      USER_ID,
      'hashed-raw-token',
      'new@example.com',
      new Date(Date.now() + 3_600_000),
      new Date(),
    );
    await tokenRepo.save(usedToken);

    const result = await confirm('raw-token');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.name).toBe('InvalidTokenError');
    }
  });

  test('token not found returns InvalidTokenError', async () => {
    const result = await confirm('nonexistent-token');
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.name).toBe('InvalidTokenError');
    }
  });

  test('valid token whose account has since been deleted returns InvalidTokenError', async () => {
    const token = createValidToken('hashed-raw-token');
    await tokenRepo.save(token);
    (userRepo.findById as jest.Mock).mockResolvedValue(null);

    const result = await confirm('raw-token');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.name).toBe('InvalidTokenError');
    }
    expect(userRepo.saveChanges).not.toHaveBeenCalled();
    const untouched = await tokenRepo.findByTokenHash('hashed-raw-token');
    expect(untouched?.isUsed).toBe(false);
    expect(await auditRepo.findAll()).toHaveLength(0);
  });
});
