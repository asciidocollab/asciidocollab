import { ResetPasswordUseCase } from '../../../src/use-cases/auth/reset-password';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { InMemoryPasswordResetTokenRepository } from '../../ports/auth-tokens/in-memory-password-reset-token.repository';
import { InMemoryEmailChangeTokenRepository } from '../../ports/auth-tokens/in-memory-email-change-token.repository';
import { InMemorySessionRepository } from '../../ports/user/in-memory-session.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { agentRevocationWorld } from '../../services/agent-revocation-world';
import { ProjectId } from '../../../src/value-objects/ids/project-id';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { EmailChangeTokenId } from '../../../src/value-objects/ids/email-change-token-id';
import { PasswordResetToken } from '../../../src/entities/password-reset-token';
import { PasswordResetTokenId } from '../../../src/value-objects/ids/password-reset-token-id';
import { PasswordHasher } from '../../../src/services/password-hasher';
import { PasswordPolicy } from '../../../src/value-objects/identity/password-policy';
import type { TokenGenerator } from '../../../src/services/token-generator';
import { InvalidTokenError } from '../../../src/errors/auth/invalid-token';
import { ValidationError } from '../../../src/errors/common/validation-error';
import { PasswordReuseError } from '../../../src/errors/auth/password-reuse';
import { randomUUID } from 'crypto';

const VALID_PASSWORD = 'NewP@ssw0rd123!';
const RAW_TOKEN = 'raw-token';
const TOKEN_HASH = 'hashed-raw-token';

const defaultPolicy: PasswordPolicy = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireDigits: true,
  requireSymbols: false,
};

function makeTokenGenerator(): TokenGenerator {
  return {
    generatePasswordResetToken: jest.fn(),
    generateInvitationToken: jest.fn(),
    generateEmailVerificationToken: jest.fn(),
    hashToken: jest.fn().mockReturnValue(TOKEN_HASH),
  };
}

/** Knows one password, the new one. Its first hash is `new-hash`; like a salted hash, no two are the same. */
function makePasswordHasher(): PasswordHasher {
  let salt = '';
  return {
    hash: jest.fn(async () => {
      const hash = `new-hash${salt}`;
      salt += '+';
      return hash;
    }),
    verify: jest.fn(async (hash: string, plain: string) => hash.startsWith('new-hash') && plain === VALID_PASSWORD),
  };
}

function makeUser(id: UserId): User {
  return new User(id, Email.create('user@example.com'), 'Test', 'old-hash', [], null, null, false, new Timestamps(), true, 'SELF_REGISTERED');
}

function makeToken(userId: UserId, expired = false, tokenHash = TOKEN_HASH): PasswordResetToken {
  const expiresAt = expired ? new Date(Date.now() - 1000) : new Date(Date.now() + 3_600_000);
  return new PasswordResetToken(PasswordResetTokenId.create(randomUUID()), userId, tokenHash, expiresAt, null, new Date());
}

function pendingEmailChange(userId: UserId): EmailChangeToken {
  return new EmailChangeToken(
    EmailChangeTokenId.create(randomUUID()), userId, `email-change-${userId.value}`, 'new@example.com', new Date(Date.now() + 3_600_000), null,
  );
}

describe('ResetPasswordUseCase', () => {
  let userRepo: InMemoryUserRepository;
  let tokenRepo: InMemoryPasswordResetTokenRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let sessionRepo: InMemorySessionRepository;
  let emailChanges: InMemoryEmailChangeTokenRepository;
  let agents: Awaited<ReturnType<typeof agentRevocationWorld>>;

  beforeEach(async () => {
    agents = await agentRevocationWorld();
    userRepo = new InMemoryUserRepository();
    tokenRepo = new InMemoryPasswordResetTokenRepository(userRepo);
    emailChanges = new InMemoryEmailChangeTokenRepository(userRepo);
    auditLogRepo = new InMemoryAuditLogRepository();
    sessionRepo = new InMemorySessionRepository();
  });

  function makeUseCase(hasher = makePasswordHasher()) {
    return new ResetPasswordUseCase(userRepo, tokenRepo, hasher, makeTokenGenerator(), defaultPolicy, auditLogRepo, sessionRepo, emailChanges, agents.endAgentGrant);
  }

  test('returns InvalidTokenError when token not found', async () => {
    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
  });

  test('returns ValidationError for weak password', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const result = await makeUseCase().execute(RAW_TOKEN, 'weak', 5);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(ValidationError);
  });

  test('returns InvalidTokenError when token is expired', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId, true));
    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(InvalidTokenError);
  });

  test('returns PasswordReuseError when new password is in history', async () => {
    const userId = UserId.create(randomUUID());
    const userWithHistory = new User(userId, Email.create('user@example.com'), 'Test', 'old-hash', ['new-hash'], null, null, false, new Timestamps(), true, 'SELF_REGISTERED');
    await userRepo.save(userWithHistory);
    await tokenRepo.save(makeToken(userId));
    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toBeInstanceOf(PasswordReuseError);
  });

  test('revokes every agent grant of the user and tells the user the reset is why', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const grant = await agents.grant(randomUUID(), userId, [ProjectId.create('550e8400-e29b-41d4-a716-446655440077')]);

    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);

    expect(result.success).toBe(true);
    expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'REVOKED', revokedReason: 'PASSWORD_RESET' });
    expect(agents.closed).toHaveLength(1);
    const notices = await agents.notifications.listForUser(userId, { unreadOnly: false, limit: 10 });
    expect(notices.map((notice) => notice.kind)).toEqual(['AGENT_REVOKED']);
  });

  test('resets password, updates history, and marks token used on success', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(true);
    if (result.success) expect(result.value.userId.value).toBe(userId.value);
    const updated = await userRepo.findById(userId);
    expect(updated?.passwordHash).toBe('new-hash');
    expect(await tokenRepo.findByTokenHash(TOKEN_HASH)).toBeNull();
  });

  test('ends every other link of the user, and nobody else\'s', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    await tokenRepo.save(makeToken(userId, false, 'second'));
    await tokenRepo.save(makeToken(UserId.create(randomUUID()), false, 'somebody-else'));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await tokenRepo.findByTokenHash('second')).toBeNull();
    expect(await tokenRepo.findByTokenHash('somebody-else')).not.toBeNull();
  });

  test('changes nothing when the link was ended after it was read', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const hasher = makePasswordHasher();
    jest.mocked(hasher.hash).mockImplementationOnce(async () => {
      await tokenRepo.deleteByUserId(userId);
      return 'new-hash';
    });

    expect(await makeUseCase(hasher).execute(RAW_TOKEN, VALID_PASSWORD, 5))
      .toMatchObject({ success: false, error: expect.any(InvalidTokenError) });

    expect(await userRepo.findById(userId)).toMatchObject({ passwordHash: 'old-hash' });
  });

  test('can be repeated with the same link when the sessions could not be ended', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    sessionRepo.sessions.set('first', userId.value);
    jest.spyOn(sessionRepo, 'deleteByUserId').mockRejectedValueOnce(new Error('database down'));

    await expect(makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).rejects.toThrow('database down');
    // The password is stored by then, so the reset is on record even when nobody repeats it.
    expect(await auditLogRepo.findAll()).toEqual([expect.objectContaining({ action: 'auth.password_reset' })]);
    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(sessionRepo.sessions.size).toBe(0);
  });

  test('can be repeated any number of times, and the password goes into the history once', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const hasher = makePasswordHasher();
    const failing = jest.spyOn(sessionRepo, 'deleteByUserId').mockRejectedValue(new Error('database down'));
    for (let attempt = 0; attempt < 3; attempt += 1) {
      await expect(makeUseCase(hasher).execute(RAW_TOKEN, VALID_PASSWORD, 5)).rejects.toThrow('database down');
    }
    failing.mockRestore();

    expect(await makeUseCase(hasher).execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await userRepo.findById(userId)).toMatchObject({ passwordHash: 'new-hash', passwordHistory: ['old-hash'] });
    expect(sessionRepo.deletedUserIds).toHaveLength(1);
  });

  test('refuses a repeat when another password was stored in between', async () => {
    const userId = UserId.create(randomUUID());
    const user = makeUser(userId).with({ passwordHash: 'new-hash' });
    await userRepo.save(user);
    await tokenRepo.save(makeToken(userId));
    const hasher = makePasswordHasher();
    jest.mocked(hasher.verify).mockImplementationOnce(async () => {
      await userRepo.save(user.with({ passwordHash: 'other-hash' }));
      return true;
    });

    expect(await makeUseCase(hasher).execute(RAW_TOKEN, VALID_PASSWORD, 5))
      .toMatchObject({ success: false, error: expect.any(InvalidTokenError) });
  });

  test('marks the address verified, as the link was sent to it', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId).with({ emailVerified: false }));
    await tokenRepo.save(makeToken(userId));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await userRepo.findById(userId)).toMatchObject({ emailVerified: true, passwordHash: 'new-hash' });
  });

  test('changes nothing, and keeps the link, when the account was changed in between', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId).with({ emailVerified: false }));
    await tokenRepo.save(makeToken(userId));
    jest.spyOn(userRepo, 'saveChanges').mockResolvedValueOnce(false);

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5))
      .toMatchObject({ success: false, error: expect.any(InvalidTokenError) });

    expect(await userRepo.findById(userId)).toMatchObject({ emailVerified: false, passwordHash: 'old-hash' });
    expect(await tokenRepo.findByTokenHash(TOKEN_HASH)).not.toBeNull();
  });

  test('leaves the address unverified when the reset is refused', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId).with({ emailVerified: false }));
    await tokenRepo.save(makeToken(userId, true));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: false });

    expect(await userRepo.findById(userId)).toMatchObject({ emailVerified: false });
  });

  test('ends every session of the user, and nobody else\'s', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    sessionRepo.sessions.set('first', userId.value);
    sessionRepo.sessions.set('second', userId.value);
    sessionRepo.sessions.set('somebody-else', randomUUID());

    await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);

    expect([...sessionRepo.sessions.keys()]).toEqual(['somebody-else']);
  });

  test('drops the pending email change of the user, and nobody else\'s', async () => {
    const userId = UserId.create(randomUUID());
    const somebodyElse = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    await emailChanges.save(pendingEmailChange(userId));
    await emailChanges.save(pendingEmailChange(somebodyElse));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await emailChanges.findActiveByUserId(userId)).toBeNull();
    expect(await emailChanges.findActiveByUserId(somebodyElse)).not.toBeNull();
  });

  test('can be repeated with the same link when the pending email change could not be dropped', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    await emailChanges.save(pendingEmailChange(userId));
    jest.spyOn(emailChanges, 'deleteByUserId').mockRejectedValueOnce(new Error('database down'));

    await expect(makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).rejects.toThrow('database down');
    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await emailChanges.findActiveByUserId(userId)).toBeNull();
  });

  test('keeps the old password when the pending email change cannot be dropped', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    await emailChanges.save(pendingEmailChange(userId));
    jest.spyOn(emailChanges, 'deleteByUserId').mockRejectedValueOnce(new Error('database down'));

    await expect(makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).rejects.toThrow('database down');

    expect(await userRepo.findById(userId)).toMatchObject({ passwordHash: 'old-hash' });
  });

  test('drops an email change that was asked for while the password was being stored', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const saveChanges = userRepo.saveChanges.bind(userRepo);
    jest.spyOn(userRepo, 'saveChanges').mockImplementationOnce(async (loaded, updated) => {
      await emailChanges.save(pendingEmailChange(userId));
      return saveChanges(loaded, updated);
    });

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: true });

    expect(await emailChanges.findActiveByUserId(userId)).toBeNull();
  });

  test('keeps the pending email change when the reset is refused', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId, true));
    await emailChanges.save(pendingEmailChange(userId));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5)).toMatchObject({ success: false });

    expect(await emailChanges.findActiveByUserId(userId)).not.toBeNull();
  });

  test('refuses a link whose account is gone', async () => {
    await tokenRepo.save(makeToken(UserId.create(randomUUID())));

    expect(await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5))
      .toMatchObject({ success: false, error: expect.any(InvalidTokenError) });
  });

  test('leaves the sessions alone when the reset is refused', async () => {
    await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(sessionRepo.deletedUserIds).toEqual([]);
  });

  test('records an audit log entry on successful password reset', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const result = await makeUseCase().execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(true);
    const logs = await auditLogRepo.findAll();
    expect(logs).toHaveLength(1);
    expect(logs[0].action).toBe('auth.password_reset');
    expect(logs[0].resourceType).toBe('User');
    expect(logs[0].resourceId).toBe(userId.value);
  });

  test('a failed audit write does NOT fail the reset (failure reason is business-only) and is logged', async () => {
    const userId = UserId.create(randomUUID());
    await userRepo.save(makeUser(userId));
    await tokenRepo.save(makeToken(userId));
    const throwingAudit = { save: jest.fn().mockRejectedValue(new Error('audit db down')) } as never;
    const logger = { warn: jest.fn() };
    const useCase = new ResetPasswordUseCase(
      userRepo, tokenRepo, makePasswordHasher(), makeTokenGenerator(), defaultPolicy, throwingAudit, sessionRepo, emailChanges, agents.endAgentGrant, logger,
    );

    // The password reset (the business operation) committed before the audit write,
    // and the token is single-use — so an audit-store failure must NOT surface as the
    // result. The reset succeeds; only the audit failure is logged.
    const result = await useCase.execute(RAW_TOKEN, VALID_PASSWORD, 5);
    expect(result.success).toBe(true);
    const updated = await userRepo.findById(userId);
    expect(updated?.passwordHash).toBe('new-hash');
    expect(logger.warn).toHaveBeenCalled();
  });
});
