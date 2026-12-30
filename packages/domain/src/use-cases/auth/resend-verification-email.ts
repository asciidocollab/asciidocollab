import { EmailVerificationToken } from '../../entities/email-verification-token';
import { EmailVerificationTokenId } from '../../value-objects/ids/email-verification-token-id';
import { User } from '../../entities/user';
import { Email } from '../../value-objects/identity/email';
import { UserRepository } from '../../ports/user/user.repository';
import { EmailVerificationTokenRepository } from '../../ports/auth-tokens/email-verification-token.repository';
import { TokenGenerator } from '../../services/token-generator';
import { EmailVerificationNotifier } from '../../services/email-verification-notifier';
import { Result } from '../../types/result';
import { ADDRESS_CHECK_DELAY_MS } from '../../constants';
import { waitOutDelay } from './answer-evenly';
import { randomUUID } from 'crypto';

/**
 * Sends another verification link to the owner of an unverified account.
 *
 * Anybody can ask, for any address, so the answer is always the same and takes the same time.
 */
export class ResendVerificationEmailUseCase {
  /**
   * @param userRepo - Finds the account of an address.
   * @param tokenRepo - Stores the token of the link.
   * @param tokenGenerator - Makes the token.
   * @param notifier - Sends the link, without waiting for its delivery.
   * @param emailVerificationRequired - Whether accounts need a verified address; nothing is sent when not.
   */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly tokenRepo: EmailVerificationTokenRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly notifier: EmailVerificationNotifier,
    private readonly emailVerificationRequired: boolean,
  ) {}

  /**
   * Sends a fresh link if the address has an account that needs one.
   *
   * @param email - The address somebody asks for.
   * @param mayMail - False when the address got enough mail already; nothing is sent then, and the answer is the same.
   * @returns Always success, whether or not a mail was sent.
   */
  async execute(email: Email, mayMail = true): Promise<Result<undefined, Error>> {
    const startedAt = Date.now();
    try {
      const user = mayMail ? await this.userRepo.findByEmail(email) : null;
      if (user && !user.emailVerified && this.emailVerificationRequired) await this.sendLink(user);
    } finally {
      await waitOutDelay(startedAt, ADDRESS_CHECK_DELAY_MS);
    }
    return { success: true, value: undefined };
  }

  /** Stores a new token and sends it. Earlier links stay valid, because this one may never arrive. */
  private async sendLink(user: User): Promise<void> {
    const tokenData = this.tokenGenerator.generateEmailVerificationToken();
    await this.tokenRepo.save(new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      user.id,
      tokenData.hashedToken,
      tokenData.expiresAt,
      null,
      new Date(),
    ));

    try {
      await this.notifier.sendResendVerificationEmail(user.email, tokenData.token);
    } catch {
      // Not told to the caller, who would learn that the address has an account. They can ask again.
    }
  }
}
