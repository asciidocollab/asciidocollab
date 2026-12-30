import { ChangePasswordUseCase } from '../../../src/use-cases/auth/change-password';
import { UserRepository } from '../../../src/ports/user/user.repository';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { PasswordPolicy } from '../../../src/value-objects/identity/password-policy';
import { PasswordHasher } from '../../../src/services/password-hasher';
import { BreachChecker } from '../../../src/services/breach-checker';
import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { EmailChangeTokenId } from '../../../src/value-objects/ids/email-change-token-id';
import { InMemoryPasswordResetTokenRepository } from '../../ports/auth-tokens/in-memory-password-reset-token.repository';
import { PasswordResetToken } from '../../../src/entities/password-reset-token';
import { PasswordResetTokenId } from '../../../src/value-objects/ids/password-reset-token-id';
import { InMemoryEmailChangeTokenRepository } from '../../ports/auth-tokens/in-memory-email-change-token.repository';
import { InMemorySessionRepository } from '../../ports/user/in-memory-session.repository';
import { InMemoryAuthAttemptTelemetryRepository } from '../../ports/admin/in-memory-auth-attempt-telemetry.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { agentRevocationWorld } from '../../services/agent-revocation-world';
import { ProjectId } from '../../../src/value-objects/ids/project-id';

const CURRENT_SESSION = 'current-session';
const HOUR = 3_600_000;

function createTestUser(passwordHash: string = 'current-hash'): User {
  return new User(
    UserId.create('550e8400-e29b-41d4-a716-446655440000'),
    Email.create('test@example.com'),
    'Test User',
    passwordHash,
    [],
    null,
    null,
    false,
    new Timestamps(),
  );
}

function pendingEmailChange(userId: UserId, id = '550e8400-e29b-41d4-a716-446655440071'): EmailChangeToken {
  return new EmailChangeToken(EmailChangeTokenId.create(id), userId, `hash-${id}`, 'new@example.com', new Date(Date.now() + 3_600_000), null);
}

describe('ChangePasswordUseCase', () => {
  let useCase: ChangePasswordUseCase;
  let userRepo: UserRepository;
  let passwordHasher: PasswordHasher;
  let breachChecker: BreachChecker;
  let failedSignIns: InMemoryAuthAttemptTelemetryRepository;
  let auditLogRepo: InMemoryAuditLogRepository;
  let sessionRepo: InMemorySessionRepository;
  let emailChanges: InMemoryEmailChangeTokenRepository;
  let passwordResets: InMemoryPasswordResetTokenRepository;
  let agents: Awaited<ReturnType<typeof agentRevocationWorld>>;

  const defaultPolicy: PasswordPolicy = {
    minLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireDigits: true,
    requireSymbols: false,
  };

  beforeEach(async () => {
    agents = await agentRevocationWorld();
    const testUser = createTestUser();

    userRepo = {
      findByEmail: jest.fn().mockResolvedValue(testUser),
      saveChanges: jest.fn().mockResolvedValue(true),
      findById: jest.fn().mockResolvedValue(testUser),
    } as unknown as UserRepository;

    passwordHasher = {
      hash: jest.fn().mockResolvedValue('new-hashed-password'),
      verify: jest.fn().mockResolvedValue(true),
    } as unknown as PasswordHasher;

    breachChecker = {
      isBreached: jest.fn().mockResolvedValue(false),
    } as unknown as BreachChecker;

    failedSignIns = new InMemoryAuthAttemptTelemetryRepository();
    auditLogRepo = new InMemoryAuditLogRepository();
    sessionRepo = new InMemorySessionRepository();
    emailChanges = new InMemoryEmailChangeTokenRepository(userRepo);
    passwordResets = new InMemoryPasswordResetTokenRepository(userRepo);
    sessionRepo.sessions.set(CURRENT_SESSION, testUser.id.value);
    sessionRepo.sessions.set('other-session', testUser.id.value);
    sessionRepo.sessions.set('somebody-else', '550e8400-e29b-41d4-a716-446655440009');

    useCase = new ChangePasswordUseCase(
      userRepo,
      passwordHasher,
      defaultPolicy,
      breachChecker,
      auditLogRepo,
      sessionRepo,
      emailChanges,
      passwordResets,
      agents.endAgentGrant,
      failedSignIns,
      HOUR,
    );
  });

  describe('password change', () => {
    test('allows password change with valid inputs', async () => {
      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      expect(passwordHasher.hash).toHaveBeenCalledWith('NewSecureP@ssw0rd1');
      expect(userRepo.saveChanges).toHaveBeenCalled();
    });

    describe('a pending email change', () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const change = () => useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      test('is dropped, and nobody else\'s', async () => {
        const somebodyElse = UserId.create('550e8400-e29b-41d4-a716-446655440009');
        await emailChanges.save(pendingEmailChange(userId));
        await emailChanges.save(pendingEmailChange(somebodyElse, '550e8400-e29b-41d4-a716-446655440072'));

        expect(await change()).toMatchObject({ success: true });

        expect(await emailChanges.findActiveByUserId(userId)).toBeNull();
        expect(await emailChanges.findActiveByUserId(somebodyElse)).not.toBeNull();
      });

      test('is dropped when it was asked for while the password was being stored', async () => {
        jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
          await emailChanges.save(pendingEmailChange(userId));
          return true;
        });

        expect(await change()).toMatchObject({ success: true });

        expect(await emailChanges.findActiveByUserId(userId)).toBeNull();
      });

      test('that cannot be dropped keeps the old password, so the change can be repeated', async () => {
        await emailChanges.save(pendingEmailChange(userId));
        jest.spyOn(emailChanges, 'deleteByUserId').mockRejectedValueOnce(new Error('database down'));

        await expect(change()).rejects.toThrow('database down');

        expect(userRepo.saveChanges).not.toHaveBeenCalled();
      });

      test('stays when the current password is wrong', async () => {
        jest.mocked(passwordHasher.verify).mockResolvedValue(false);
        await emailChanges.save(pendingEmailChange(userId));

        expect(await change()).toMatchObject({ success: false });

        expect(await emailChanges.findActiveByUserId(userId)).not.toBeNull();
      });
    });

    describe('the password-reset links', () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const link = () => new PasswordResetToken(
        PasswordResetTokenId.create('550e8400-e29b-41d4-a716-446655440073'), userId, 'reset-hash', new Date(Date.now() + 3_600_000), null,
      );
      const change = () => useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      test('end before the new password is stored, so that one in use at the same moment does nothing', async () => {
        await passwordResets.save(link());
        const atSave = jest.fn();
        jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
          atSave(await passwordResets.findByTokenHash('reset-hash'));
          return true;
        });

        expect(await change()).toMatchObject({ success: true });

        expect(atSave).toHaveBeenCalledWith(null);
      });

      test('end also when asked for while the password was being stored', async () => {
        jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
          await passwordResets.save(link());
          return true;
        });

        expect(await change()).toMatchObject({ success: true });

        expect(await passwordResets.findByTokenHash('reset-hash')).toBeNull();
      });

      test('stay when the current password is wrong', async () => {
        jest.mocked(passwordHasher.verify).mockResolvedValue(false);
        await passwordResets.save(link());

        expect(await change()).toMatchObject({ success: false });

        expect(await passwordResets.findByTokenHash('reset-hash')).not.toBeNull();
      });
    });

    test('ends the other sessions of the user and keeps the one the change is made from', async () => {
      await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect([...sessionRepo.sessions.keys()]).toEqual([CURRENT_SESSION, 'somebody-else']);
    });

    test('changes nothing when the other sessions cannot be ended, so the same request can be sent again', async () => {
      jest.spyOn(sessionRepo, 'deleteByUserId').mockRejectedValueOnce(new Error('database down'));

      await expect(useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'), 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION,
      )).rejects.toThrow('database down');

      expect(userRepo.saveChanges).not.toHaveBeenCalled();
    });

    test('ends a session that was opened while the password was being stored', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
        sessionRepo.sessions.set('just-opened', userId.value);
        return true;
      });

      await useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      expect([...sessionRepo.sessions.keys()]).toEqual([CURRENT_SESSION, 'somebody-else']);
    });

    test('says that the password changed when nothing can be ended after it, logs each failure and still records it', async () => {
      const failure = new Error('database down');
      jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
        jest.spyOn(sessionRepo, 'deleteByUserId').mockRejectedValue(failure);
        jest.spyOn(emailChanges, 'deleteByUserId').mockRejectedValue(failure);
        jest.spyOn(passwordResets, 'deleteByUserId').mockRejectedValue(failure);
        jest.spyOn(agents.grants, 'revokeAllForUser').mockRejectedValue(failure);
        return true;
      });
      const logger = { warn: jest.fn() };
      const logged = new ChangePasswordUseCase(
        userRepo, passwordHasher, defaultPolicy, breachChecker, auditLogRepo, sessionRepo, emailChanges, passwordResets,
        agents.endAgentGrant, failedSignIns, HOUR, logger,
      );

      const result = await logged.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'), 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION,
      );

      expect(result).toMatchObject({ success: true });
      expect(logger.warn.mock.calls.map(([, meta]) => meta)).toEqual([
        { what: 'sessions', error: failure },
        { what: 'email changes', error: failure },
        { what: 'reset links', error: failure },
        { what: 'agent grants', error: failure },
      ]);
      expect(await auditLogRepo.findAll()).toHaveLength(1);
    });

    test('revokes every agent grant of the user, closes their streams and tells the user why', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const project = ProjectId.create('550e8400-e29b-41d4-a716-446655440077');
      const grant = await agents.grant('550e8400-e29b-41d4-a716-446655440071', userId, [project]);
      const other = await agents.grant('550e8400-e29b-41d4-a716-446655440072', UserId.create('550e8400-e29b-41d4-a716-446655440009'), [project]);

      await useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'REVOKED', revokedReason: 'PASSWORD_CHANGED' });
      expect(await agents.grants.findById(other.id)).toMatchObject({ state: 'ACTIVE' });
      expect(agents.closed.map((entry) => entry.id)).toEqual([`${grant.id.value}:${project.value}`]);
      const notices = await agents.notifications.listForUser(userId, { unreadOnly: false, limit: 10 });
      expect(notices.map((notice) => notice.kind)).toEqual(['AGENT_REVOKED']);
    });

    test('changes nothing when the agents cannot be stopped, so the same request can be sent again', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      jest.spyOn(agents.grants, 'revokeAllForUser').mockRejectedValueOnce(new Error('the database is away'));

      await expect(useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION)).rejects.toThrow('the database is away');

      expect(userRepo.saveChanges).not.toHaveBeenCalled();
    });

    test('stops an agent that was let in while the password was being stored', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const id = '550e8400-e29b-41d4-a716-446655440071';
      jest.mocked(userRepo.saveChanges).mockImplementationOnce(async () => {
        await agents.grant(id, userId, [ProjectId.create('550e8400-e29b-41d4-a716-446655440077')]);
        return true;
      });

      await useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      const [grant] = await agents.grants.listForUser(userId);
      expect(grant).toMatchObject({ state: 'REVOKED', revokedReason: 'PASSWORD_CHANGED' });
    });

    test('leaves agent grants alone when the change is refused', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const grant = await agents.grant('550e8400-e29b-41d4-a716-446655440071', userId, [ProjectId.create('550e8400-e29b-41d4-a716-446655440077')]);
      jest.mocked(passwordHasher.verify).mockResolvedValue(false);

      await useCase.execute(userId, 'WrongP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION);

      expect(await agents.grants.findById(grant.id)).toMatchObject({ state: 'ACTIVE' });
    });

    test('records an audit log entry on successful password change', async () => {
      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      const logs = await auditLogRepo.findAll();
      expect(logs).toHaveLength(1);
      expect(logs[0].action).toBe('auth.password_changed');
      expect(logs[0].resourceType).toBe('User');
      expect(logs[0].resourceId).toBe('550e8400-e29b-41d4-a716-446655440000');
    });

    test('a failed audit write does NOT fail the password change (failure reason is business-only) and is logged', async () => {
      const throwingAudit = { save: jest.fn().mockRejectedValue(new Error('audit db down')) } as never;
      const logger = { warn: jest.fn() };
      const useCaseWithLogger = new ChangePasswordUseCase(
        userRepo,
        passwordHasher,
        defaultPolicy,
        breachChecker,
        throwingAudit,
        sessionRepo,
        emailChanges,
        passwordResets,
        agents.endAgentGrant,
        failedSignIns,
        HOUR,
        logger,
      );

      // The password change (the business operation) committed before the audit write, so an
      // audit-store failure must NOT surface as the result. The change succeeds; only the
      // audit failure is logged.
      const result = await useCaseWithLogger.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      expect(passwordHasher.hash).toHaveBeenCalledWith('NewSecureP@ssw0rd1');
      expect(userRepo.saveChanges).toHaveBeenCalled();
      expect(logger.warn).toHaveBeenCalled();
    });

    test('rejects password change with weak password', async () => {
      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'weak',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.name).toBe('ValidationError');
      }
    });

    test('rejects password change when new password is breached', async () => {
      (breachChecker.isBreached as jest.Mock).mockResolvedValue(true);

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'BreachedP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.message).toContain('breach');
      }
      expect(passwordHasher.hash).not.toHaveBeenCalled();
      expect(userRepo.saveChanges).not.toHaveBeenCalled();
    });

    test('allows password change when new password is not breached', async () => {
      (breachChecker.isBreached as jest.Mock).mockResolvedValue(false);

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      expect(passwordHasher.hash).toHaveBeenCalledWith('NewSecureP@ssw0rd1');
      expect(userRepo.saveChanges).toHaveBeenCalled();
    });
  });

  describe('authentication guards', () => {
    test('returns InvalidPasswordError when user is not found', async () => {
      (userRepo.findById as jest.Mock).mockResolvedValue(null);

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.name).toBe('InvalidPasswordError');
    });

    test('returns InvalidPasswordError when current password is wrong', async () => {
      (passwordHasher.verify as jest.Mock).mockResolvedValue(false);

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'WrongPassword1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.name).toBe('InvalidPasswordError');
      expect(sessionRepo.deletedUserIds).toEqual([]);
    });

    test('counts a wrong current password as a failed sign-in, and a right one not', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');
      const context = { ipAddress: '203.0.113.7', userAgent: 'jest' };
      jest.mocked(passwordHasher.verify).mockResolvedValueOnce(false);

      await useCase.execute(userId, 'WrongPassword1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION, context);
      await useCase.execute(userId, 'CurrentP@ssw0rd1', 'NewSecureP@ssw0rd1', 5, CURRENT_SESSION, context);

      expect(await failedSignIns.findAll()).toEqual([
        expect.objectContaining({ identifier: 'test@example.com', eventType: 'failed_sign_in', ipAddress: context.ipAddress, attemptCount: 1 }),
      ]);
    });

    test('refuses the current password as the new one, and ends nothing', async () => {
      const userId = UserId.create('550e8400-e29b-41d4-a716-446655440000');

      const result = await useCase.execute(userId, 'CurrentP@ssw0rd1', 'CurrentP@ssw0rd1', 5, CURRENT_SESSION);

      expect(result).toMatchObject({ success: false, error: { name: 'PasswordReuseError' } });
      expect(userRepo.saveChanges).not.toHaveBeenCalled();
      expect(sessionRepo.deletedUserIds).toEqual([]);
    });

    test('returns PasswordReuseError when new password matches a recent password', async () => {
      // Simulate a user with one entry in password history
      const userWithHistory = new User(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        Email.create('test@example.com'),
        'Test User',
        'current-hash',
        ['old-hash-1'],
        null,
        null,
        false,
        new Timestamps(),
      );
      (userRepo.findById as jest.Mock).mockResolvedValue(userWithHistory);
      // Current password verifies OK, but new password matches a history hash
      (passwordHasher.verify as jest.Mock)
        .mockResolvedValueOnce(true)  // current password is correct
        .mockResolvedValueOnce(true); // new password matches 'old-hash-1'

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'OldP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.name).toBe('PasswordReuseError');
    });
  });

  describe('breach checker failure resilience', () => {
    test('allows password change when breach checker throws', async () => {
      (breachChecker.isBreached as jest.Mock).mockRejectedValue(new Error('HIBP API unavailable'));

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      expect(userRepo.saveChanges).toHaveBeenCalled();
    });

    test('allows password change when breach checker times out', async () => {
      (breachChecker.isBreached as jest.Mock).mockRejectedValue(new Error('Request timeout'));

      const result = await useCase.execute(
        UserId.create('550e8400-e29b-41d4-a716-446655440000'),
        'CurrentP@ssw0rd1',
        'NewSecureP@ssw0rd1',
        5,
        CURRENT_SESSION,
      );

      expect(result.success).toBe(true);
      expect(userRepo.saveChanges).toHaveBeenCalled();
    });
  });
});
