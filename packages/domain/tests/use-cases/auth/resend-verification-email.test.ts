import { ResendVerificationEmailUseCase } from '../../../src/use-cases/auth/resend-verification-email';
import { InMemoryUserRepository } from '../../ports/user/in-memory-user.repository';
import { InMemoryEmailVerificationTokenRepository } from '../../ports/auth-tokens/in-memory-email-verification-token.repository';
import { User } from '../../../src/entities/user';
import { UserId } from '../../../src/value-objects/ids/user-id';
import { Email } from '../../../src/value-objects/identity/email';
import { Timestamps } from '../../../src/value-objects/common/timestamps';
import type { TokenGenerator, PasswordResetTokenData } from '../../../src/services/token-generator';
import type { EmailVerificationNotifier } from '../../../src/services/email-verification-notifier';
import { EmailVerificationToken } from '../../../src/entities/email-verification-token';
import { EmailVerificationTokenId } from '../../../src/value-objects/ids/email-verification-token-id';
import { randomUUID } from 'crypto';

const ADDRESS = Email.create('user@example.com');

const tokenData: PasswordResetTokenData = {
  token: 'raw-verify-token',
  hashedToken: 'hashed-verify-token',
  expiresAt: new Date(Date.now() + 86_400_000),
};

const tokenGenerator: TokenGenerator = {
  generatePasswordResetToken: () => tokenData,
  generateInvitationToken: () => tokenData,
  generateEmailVerificationToken: () => tokenData,
  hashToken: (t) => `hashed:${t}`,
};

function makeUser(emailVerified: boolean): User {
  return new User(
    UserId.create(randomUUID()),
    ADDRESS,
    'Test User',
    'hash',
    [],
    null,
    null,
    false,
    new Timestamps(),
    emailVerified,
    'SELF_REGISTERED',
  );
}

describe('ResendVerificationEmailUseCase', () => {
  let userRepo: InMemoryUserRepository;
  let tokenRepo: InMemoryEmailVerificationTokenRepository;
  let notifier: EmailVerificationNotifier;
  let useCase: ResendVerificationEmailUseCase;

  beforeEach(() => {
    userRepo = new InMemoryUserRepository();
    tokenRepo = new InMemoryEmailVerificationTokenRepository();
    notifier = {
      sendVerificationEmail: jest.fn().mockResolvedValue(undefined),
      sendResendVerificationEmail: jest.fn().mockResolvedValue(undefined),
    };
    useCase = new ResendVerificationEmailUseCase(userRepo, tokenRepo, tokenGenerator, notifier, true);
    jest.useFakeTimers();
  });

  afterEach(() => jest.useRealTimers());

  /** Asks for a link and gives the answer with the time it took, without waiting for real time to pass. */
  async function ask(address: Email = ADDRESS, target = useCase, mayMail = true) {
    const startedAt = Date.now();
    const asking = target.execute(address, mayMail);
    asking.catch(() => {}); // Handled by the caller, who gets it only after the timers.
    await jest.runAllTimersAsync();
    return { result: await asking, duration: Date.now() - startedAt };
  }

  test('sends a new link to an unverified account', async () => {
    const user = makeUser(false);
    await userRepo.save(user);

    await ask();

    expect(notifier.sendResendVerificationEmail).toHaveBeenCalledWith(
      expect.objectContaining({ value: ADDRESS.value }),
      tokenData.token,
    );
    expect(await tokenRepo.findByTokenHash(tokenData.hashedToken)).toMatchObject({ userId: user.id, usedAt: null });
  });

  test('sends nothing when the address got enough mail, and takes the same time', async () => {
    await userRepo.save(makeUser(false));

    expect(await ask(ADDRESS, useCase, false)).toEqual({ result: { success: true, value: undefined }, duration: 500 });

    expect(notifier.sendResendVerificationEmail).not.toHaveBeenCalled();
    expect(await tokenRepo.findByTokenHash(tokenData.hashedToken)).toBeNull();
  });

  test('keeps the earlier links, as nobody learns here whether the new one is delivered', async () => {
    const user = makeUser(false);
    await userRepo.save(user);
    await tokenRepo.save(new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()), user.id, 'earlier', tokenData.expiresAt, null, new Date(),
    ));

    await ask();

    expect(await tokenRepo.findByTokenHash('earlier')).not.toBeNull();
    expect(await tokenRepo.findByTokenHash(tokenData.hashedToken)).not.toBeNull();
  });

  test('stores the link before it sends it, so that every link that arrives works', async () => {
    await userRepo.save(makeUser(false));
    jest.spyOn(tokenRepo, 'save').mockRejectedValue(new Error('no database'));

    await expect(ask()).rejects.toThrow('no database');

    expect(notifier.sendResendVerificationEmail).not.toHaveBeenCalled();
  });

  describe('sends nothing', () => {
    test.each<[string, () => Promise<void>, boolean]>([
      ['to an address without an account', async () => {}, true],
      ['to a verified account', async () => userRepo.save(makeUser(true)), true],
      ['to an unverified account while no verification is needed', async () => userRepo.save(makeUser(false)), false],
    ])('%s, and answers as if it had', async (_case, prepare, required) => {
      await prepare();
      const target = new ResendVerificationEmailUseCase(userRepo, tokenRepo, tokenGenerator, notifier, required);

      const answer = await ask(ADDRESS, target);

      expect(answer).toEqual({ result: { success: true, value: undefined }, duration: 500 });
      expect(notifier.sendResendVerificationEmail).not.toHaveBeenCalled();
      expect(await tokenRepo.findByTokenHash(tokenData.hashedToken)).toBeNull();
    });
  });

  test('takes the same time when it stores a link', async () => {
    await userRepo.save(makeUser(false));
    const save = tokenRepo.save.bind(tokenRepo);
    jest.spyOn(tokenRepo, 'save').mockImplementation(async (token) => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      await save(token);
    });

    expect(await ask()).toEqual({ result: { success: true, value: undefined }, duration: 500 });
  });

  test('answers the same when the mail cannot be handed over', async () => {
    await userRepo.save(makeUser(false));
    jest.mocked(notifier.sendResendVerificationEmail).mockRejectedValue(new Error('SMTP failure'));

    expect(await ask()).toEqual({ result: { success: true, value: undefined }, duration: 500 });
  });
});
