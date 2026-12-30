import { User } from '../../../src/entities/user';
import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { EmailVerificationToken } from '../../../src/entities/email-verification-token';
import { PasswordResetToken } from '../../../src/entities/password-reset-token';
import { BreachChecker } from '../../../src/services/breach-checker';
import { PasswordHasher } from '../../../src/services/password-hasher';
import { TokenGenerator } from '../../../src/services/token-generator';
import { ChangePasswordUseCase } from '../../../src/use-cases/auth/change-password';
import { ConfirmEmailChangeUseCase } from '../../../src/use-cases/auth/confirm-email-change';
import { ResetPasswordUseCase } from '../../../src/use-cases/auth/reset-password';
import { UpdateDisplayNameUseCase } from '../../../src/use-cases/auth/update-display-name';
import { VerifyEmailUseCase } from '../../../src/use-cases/auth/verify-email';
import { SetAdminStatusUseCase } from '../../../src/use-cases/settings/set-admin-status';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { EmailChangeTokenId } from '../../../src/value-objects/ids/email-change-token-id';
import { EmailVerificationTokenId } from '../../../src/value-objects/ids/email-verification-token-id';
import { PasswordResetTokenId } from '../../../src/value-objects/ids/password-reset-token-id';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { PasswordPolicy } from '../../../src/value-objects/identity/password-policy';
import { InMemoryAuthAttemptTelemetryRepository } from '../../ports/admin/in-memory-auth-attempt-telemetry.repository';
import { InMemoryAuditLogRepository } from '../../ports/admin/in-memory-audit-log.repository';
import { InMemoryEmailChangeTokenRepository } from '../../ports/auth-tokens/in-memory-email-change-token.repository';
import { InMemoryEmailVerificationTokenRepository } from '../../ports/auth-tokens/in-memory-email-verification-token.repository';
import { InMemoryPasswordResetTokenRepository } from '../../ports/auth-tokens/in-memory-password-reset-token.repository';
import { InMemorySessionRepository } from '../../ports/user/in-memory-session.repository';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { agentRevocationWorld } from '../../services/agent-revocation-world';

const USER_ID = UserId.create('550e8400-e29b-41d4-a716-446655440000');
const ADMIN_ID = UserId.create('550e8400-e29b-41d4-a716-446655440001');
const TOKEN_ID = '550e8400-e29b-41d4-a716-446655440002';
const NEW_PASSWORD = 'NewP@ssw0rd123!';
const IN_AN_HOUR = new Date(Date.now() + 3_600_000);

const policy: PasswordPolicy = {
  minLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireDigits: true,
  requireSymbols: false,
};

const hasher: PasswordHasher = {
  hash: async (password) => `hash of ${password}`,
  verify: async (hash, password) => hash === `hash of ${password}`,
};

const breachChecker: BreachChecker = { isBreached: async () => false };

const token = { token: 'raw', hashedToken: 'hash of raw', expiresAt: IN_AN_HOUR };
const tokenGenerator: TokenGenerator = {
  generatePasswordResetToken: () => token,
  generateInvitationToken: () => token,
  generateEmailVerificationToken: () => token,
  hashToken: (raw) => `hash of ${raw}`,
};

/** What a person enters on the page behind a link. */
const entry = { token: 'raw', password: 'old', context: {}, windowSizeMs: 3_600_000 };

/** A user in whom no field holds the value a new user would get. */
function customizedUser(): User {
  return new User(
    USER_ID, Email.create('user@example.com'), 'Test User', 'hash of old', ['hash of older'], 'subject', 'secret', true,
    new Timestamps(new Date('2025-01-01'), new Date('2025-01-02')), false, 'INVITED', 'bottts-neutral', 'dark',
  );
}

describe('Changing one thing about an account', () => {
  let users: InMemoryUserRepository;
  let auditLog: InMemoryAuditLogRepository;
  let sessions: InMemorySessionRepository;
  let emailChanges: InMemoryEmailChangeTokenRepository;
  let passwordResets: InMemoryPasswordResetTokenRepository;
  let failedSignIns: InMemoryAuthAttemptTelemetryRepository;
  let agents: Awaited<ReturnType<typeof agentRevocationWorld>>;

  beforeEach(async () => {
    agents = await agentRevocationWorld();
    users = new InMemoryUserRepository();
    emailChanges = new InMemoryEmailChangeTokenRepository(users);
    passwordResets = new InMemoryPasswordResetTokenRepository(users);
    failedSignIns = new InMemoryAuthAttemptTelemetryRepository();
    auditLog = new InMemoryAuditLogRepository();
    sessions = new InMemorySessionRepository();
    await users.save(customizedUser());
    await users.save(new User(ADMIN_ID, Email.create('admin@example.com'), 'Admin', 'hash', [], null, null, true));
  });

  /** Each change, with the only fields it may touch. */
  const changes: Array<[string, () => Promise<{ success: boolean }>, object]> = [
    [
      'the password',
      () => new ChangePasswordUseCase(users, hasher, policy, breachChecker, auditLog, sessions, emailChanges, passwordResets, agents.endAgentGrant, failedSignIns, 3_600_000)
        .execute(USER_ID, 'old', NEW_PASSWORD, 5, 'session'),
      { passwordHash: `hash of ${NEW_PASSWORD}`, passwordHistory: ['hash of older', 'hash of old'] },
    ],
    [
      'a forgotten password',
      async () => {
        await passwordResets.save(
          new PasswordResetToken(PasswordResetTokenId.create(TOKEN_ID), USER_ID, 'hash of raw', IN_AN_HOUR, null, new Date()),
        );
        return new ResetPasswordUseCase(users, passwordResets, hasher, tokenGenerator, policy, auditLog, sessions, emailChanges, agents.endAgentGrant)
          .execute('raw', NEW_PASSWORD, 5);
      },
      { passwordHash: `hash of ${NEW_PASSWORD}`, passwordHistory: ['hash of older', 'hash of old'], emailVerified: true },
    ],
    [
      'the display name',
      () => new UpdateDisplayNameUseCase(users).execute(USER_ID, 'New Name'),
      { displayName: 'New Name' },
    ],
    [
      'the email address',
      async () => {
        await emailChanges.save(
          new EmailChangeToken(EmailChangeTokenId.create(TOKEN_ID), USER_ID, 'hash of raw', 'new@example.com', IN_AN_HOUR, null),
        );
        return new ConfirmEmailChangeUseCase({
          users, tokens: emailChanges, auditLog, failedSignIns, tokenGenerator, passwordHasher: hasher,
          notifier: { sendConfirmationEmail: jest.fn(), sendChangeRequestedNotice: jest.fn(), sendChangedNotice: jest.fn() },
        }).execute(entry);
      },
      { email: Email.create('new@example.com'), emailVerified: true },
    ],
    [
      'whether the email address is verified',
      async () => {
        const tokens = new InMemoryEmailVerificationTokenRepository();
        await tokens.save(
          new EmailVerificationToken(EmailVerificationTokenId.create(TOKEN_ID), USER_ID, 'hash of raw', IN_AN_HOUR, null, new Date()),
        );
        return new VerifyEmailUseCase({ users, tokens, auditLog, failedSignIns, tokenGenerator, passwordHasher: hasher })
          .execute(entry);
      },
      { emailVerified: true },
    ],
    [
      'the administrator rights',
      () => new SetAdminStatusUseCase(users, auditLog, sessions).execute(ADMIN_ID, USER_ID, false),
      { isAdmin: false },
    ],
  ];

  test.each(changes)('changing %s leaves everything else as it was', async (_name, change, changed) => {
    const result = await change();

    expect(result.success).toBe(true);
    expect({ ...(await users.findById(USER_ID)) }).toEqual({ ...customizedUser(), ...changed });
  });
});
