// Domain unit tests for RequestEmailChangeUseCase
import { RequestEmailChangeUseCase } from '../../../src/use-cases/auth/request-email-change';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import { EmailChangeToken } from '../../../src/entities/email-change-token';
import { EmailChangeTokenId } from '../../../src/value-objects/ids/email-change-token-id';
import { InMemoryEmailChangeTokenRepository } from '../../ports/auth-tokens/in-memory-email-change-token.repository';
import { UserRepository } from '../../../src/ports/user/user.repository';
import { TokenGenerator } from '../../../src/services/token-generator';
import { EmailChangeNotifier } from '../../../src/services/email-change-notifier';
import { InvalidPasswordError } from '../../../src/errors/auth/invalid-password';
import type { PasswordHasher } from '../../../src/services/password-hasher';
import { InMemoryAuthAttemptTelemetryRepository } from '../../ports/admin/in-memory-auth-attempt-telemetry.repository';
import { NotificationDeliveryError } from '../../../src/errors/common/notification-delivery';

const USER_ID = UserId.create('550e8400-e29b-41d4-a716-446655440000');
const CURRENT_EMAIL = 'user@example.com';
const PASSWORD = 'CurrentP@ssw0rd1!';
const CONTEXT = { ipAddress: '203.0.113.7', userAgent: 'jest' };

const passwordHasher: PasswordHasher = {
  hash: async (password) => `hash of ${password}`,
  verify: async (hash, password) => hash === `hash of ${password}`,
};

function createTestUser(email = CURRENT_EMAIL, passwordHash: string | null = `hash of ${PASSWORD}`): User {
  return new User(
    USER_ID,
    Email.create(email),
    'Test User',
    passwordHash,
    [],
    passwordHash === null ? 'saml-subject' : null,
    null,
    false,
    new Timestamps(),
  );
}

function makeTokenGenerator(): TokenGenerator {
  return {
    generatePasswordResetToken: jest.fn().mockReturnValue({
      token: 'raw-token',
      hashedToken: 'hashed-token',
      expiresAt: new Date(Date.now() + 3_600_000),
    }),
    hashToken: jest.fn().mockReturnValue('hashed-token'),
    // Unused by this use case, but part of the port: a fake that omits them is not the collaborator
    // the production code is handed.
    generateInvitationToken: jest.fn(),
    generateEmailVerificationToken: jest.fn(),
  };
}

function makeNotifier(): jest.Mocked<EmailChangeNotifier> {
  return {
    sendConfirmationEmail: jest.fn().mockResolvedValue(undefined),
    sendChangeRequestedNotice: jest.fn().mockResolvedValue(undefined),
    sendChangedNotice: jest.fn().mockResolvedValue(undefined),
  };
}

/** Asks for a new address and runs that to its end without waiting for real time to pass. */
async function run(target: RequestEmailChangeUseCase, userId: UserId, newEmail: string, currentPassword = PASSWORD) {
  const outcome = target.execute({ userId, newEmail, currentPassword, context: CONTEXT, windowSizeMs: 3_600_000 });
  outcome.catch(() => {}); // Handled by the caller, who gets it only after the timers.
  await jest.runAllTimersAsync();
  return outcome;
}

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

describe('RequestEmailChangeUseCase', () => {
  let tokenRepo: InMemoryEmailChangeTokenRepository;
  let userRepo: UserRepository;
  let tokenGenerator: TokenGenerator;
  let notifier: jest.Mocked<EmailChangeNotifier>;
  let failedSignIns: InMemoryAuthAttemptTelemetryRepository;
  let logger: { warn: jest.Mock };
  let useCase: RequestEmailChangeUseCase;

  beforeEach(() => {
    const testUser = createTestUser();
    userRepo = {
      findById: jest.fn().mockResolvedValue(testUser),
      findByEmail: jest.fn().mockResolvedValue(null),
      save: jest.fn(),
      hasAny: jest.fn(),
    } as unknown as UserRepository;
    tokenRepo = new InMemoryEmailChangeTokenRepository(userRepo);
    tokenGenerator = makeTokenGenerator();
    notifier = makeNotifier();
    failedSignIns = new InMemoryAuthAttemptTelemetryRepository();
    logger = { warn: jest.fn() };
    useCase = new RequestEmailChangeUseCase({
      users: userRepo, tokens: tokenRepo, failedSignIns, tokenGenerator, passwordHasher, notifier, logger,
    });
  });

  describe('with a wrong password', () => {
    test('refuses before the new address is looked up, sends nothing and keeps an earlier change', async () => {
      await run(useCase, USER_ID, 'mine@example.com');
      jest.clearAllMocks();

      const result = await run(useCase, USER_ID, 'new@example.com', 'wrong');

      expect(result).toEqual({ success: false, error: expect.any(InvalidPasswordError) });
      expect(userRepo.findByEmail).not.toHaveBeenCalled();
      expect(notifier.sendConfirmationEmail).not.toHaveBeenCalled();
      expect(notifier.sendChangeRequestedNotice).not.toHaveBeenCalled();
      expect(await tokenRepo.findActiveByUserId(USER_ID)).toMatchObject({ pendingEmail: 'mine@example.com' });
    });

    test('counts as a failed sign-in of the account', async () => {
      await run(useCase, USER_ID, 'new@example.com', 'wrong');

      expect(await failedSignIns.findAll()).toEqual([
        expect.objectContaining({ identifier: CURRENT_EMAIL, eventType: 'failed_sign_in', ipAddress: CONTEXT.ipAddress }),
      ]);
    });

    test('refuses also for the own address', async () => {
      expect(await run(useCase, USER_ID, CURRENT_EMAIL, 'wrong')).toMatchObject({ success: false });
    });
  });

  test('refuses an account that has no password', async () => {
    jest.mocked(userRepo.findById).mockResolvedValue(createTestUser(CURRENT_EMAIL, null));

    expect(await run(useCase, USER_ID, 'new@example.com')).toEqual({ success: false, error: expect.any(InvalidPasswordError) });
  });

  test.each([['free', null], ['taken', createTestUser('new@example.com')]])(
    'tells the old address in the same way when the new one is %s, before it is looked up', async (_state, owner) => {
      const order: string[] = [];
      notifier.sendChangeRequestedNotice.mockImplementation(async (...sent) => { order.push(`notice ${sent.join(',')}`); });
      jest.mocked(userRepo.findByEmail).mockImplementation(async () => { order.push('lookup'); return owner; });

      await run(useCase, USER_ID, 'new@example.com');

      expect(order).toEqual([`notice ${CURRENT_EMAIL}`, 'lookup']);
    },
  );

  test('goes on when the old address cannot be told, and logs it', async () => {
    const failure = new Error('SMTP down');
    notifier.sendChangeRequestedNotice.mockRejectedValue(failure);

    expect(await run(useCase, USER_ID, 'new@example.com')).toMatchObject({ success: true });

    expect(notifier.sendConfirmationEmail).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(expect.any(String), { error: failure });
  });

  test('happy path: creates token and sends confirmation email', async () => {
    const result = await run(useCase, USER_ID, 'new@example.com');
    expect(result.success).toBe(true);
    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active).not.toBeNull();
    expect(active?.pendingEmail).toBe('new@example.com');
    expect(notifier.sendConfirmationEmail).toHaveBeenCalledWith('new@example.com', 'raw-token');
  });

  test('supersedes existing active token and sends new confirmation', async () => {
    const oldToken = new EmailChangeToken(
      EmailChangeTokenId.create('550e8400-e29b-41d4-a716-446655440001'),
      USER_ID,
      'old-hash',
      'old@example.com',
      new Date(Date.now() + 3_600_000),
      null,
    );
    await tokenRepo.save(oldToken);

    const result = await run(useCase, USER_ID, 'newer@example.com');
    expect(result.success).toBe(true);

    const byOldHash = await tokenRepo.findByTokenHash('old-hash');
    expect(byOldHash).toBeNull();

    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active?.pendingEmail).toBe('newer@example.com');
    expect(notifier.sendConfirmationEmail).toHaveBeenCalledWith('newer@example.com', 'raw-token');
  });

  test('email already registered: returns success, notifier not called (enumeration prevention)', async () => {
    (userRepo.findByEmail as jest.Mock).mockResolvedValue(createTestUser('new@example.com'));
    const result = await run(useCase, USER_ID, 'new@example.com');
    expect(result.success).toBe(true);
    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active).toBeNull();
    expect(notifier.sendConfirmationEmail).not.toHaveBeenCalled();
  });

  test('an earlier link stops working whether or not the address is taken', async () => {
    await run(useCase, USER_ID, 'mine@example.com');
    expect(await tokenRepo.findActiveByUserId(USER_ID)).not.toBeNull();
    (userRepo.findByEmail as jest.Mock).mockResolvedValue(createTestUser('new@example.com'));

    await run(useCase, USER_ID, 'new@example.com');

    expect(await tokenRepo.findActiveByUserId(USER_ID)).toBeNull();
  });

  test('the own address in other capitals changes nothing, and keeps an earlier link', async () => {
    await run(useCase, USER_ID, 'mine@example.com');

    const result = await run(useCase, USER_ID, CURRENT_EMAIL.toUpperCase());

    expect(result.success).toBe(true);
    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active?.pendingEmail).toBe('mine@example.com');
    expect(notifier.sendConfirmationEmail).toHaveBeenCalledTimes(1);
  });

  test('newEmail equals current email: returns success, notifier not called (noop)', async () => {
    const result = await run(useCase, USER_ID, CURRENT_EMAIL);
    expect(result.success).toBe(true);
    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active).toBeNull();
    expect(notifier.sendConfirmationEmail).not.toHaveBeenCalled();
  });

  test('SMTP failure: notifier throws, propagates as NotificationDeliveryError', async () => {
    notifier.sendConfirmationEmail.mockRejectedValue(new Error('SMTP down'));
    await expect(run(useCase, USER_ID, 'new@example.com')).rejects.toThrow(NotificationDeliveryError);
  });

  test('unknown requester: refused without issuing a token or sending mail', async () => {
    (userRepo.findById as jest.Mock).mockResolvedValue(null);

    const result = await run(useCase, USER_ID, 'new@example.com');

    expect(result.success).toBe(false);
    const active = await tokenRepo.findActiveByUserId(USER_ID);
    expect(active).toBeNull();
    expect(notifier.sendConfirmationEmail).not.toHaveBeenCalled();
  });

  test('a non-Error delivery rejection still surfaces as NotificationDeliveryError without a cause', async () => {
    notifier.sendConfirmationEmail.mockRejectedValue('smtp exploded');

    const thrown = await run(useCase, USER_ID, 'new@example.com').catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(NotificationDeliveryError);
    expect(thrown instanceof Error ? thrown.cause : 'no error was thrown').toBeUndefined();
  });

  test.each([['free', null], ['taken', createTestUser('new@example.com')]])(
    'takes the same time when the address is %s',
    async (_state, owner) => {
      (userRepo.findByEmail as jest.Mock).mockResolvedValue(owner);
      const startedAt = Date.now();

      await run(useCase, USER_ID, 'new@example.com');

      expect(Date.now() - startedAt).toBe(500);
    },
  );
});
