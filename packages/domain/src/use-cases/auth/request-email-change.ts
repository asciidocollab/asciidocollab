import type { User } from '../../entities/user';
import { EmailChangeToken } from '../../entities/email-change-token';
import { EmailChangeTokenId } from '../../value-objects/ids/email-change-token-id';
import type { UserId } from '../../value-objects/ids/user-id';
import { Email } from '../../value-objects/identity/email';
import type { UserRepository } from '../../ports/user/user.repository';
import type { EmailChangeTokenRepository } from '../../ports/auth-tokens/email-change-token.repository';
import type { TokenGenerator } from '../../services/token-generator';
import type { EmailChangeNotifier } from '../../services/email-change-notifier';
import type { RequestContext } from '../../types/request-context';
import type { Result } from '../../types/result';
import { InvalidPasswordError } from '../../errors/auth/invalid-password';
import { NotificationDeliveryError } from '../../errors/common/notification-delivery';
import { randomUUID } from 'crypto';
import { ADDRESS_CHECK_DELAY_MS } from '../../constants';
import { waitOutDelay } from './answer-evenly';
import { checkAccountPassword, type PasswordCheckDependencies } from './check-account-password';

/** What asking for a new address reads, stores and sends. */
export interface RequestEmailChangeDependencies extends PasswordCheckDependencies {
  /** The accounts. */
  readonly users: UserRepository;
  /** Where the link for the new address is stored. */
  readonly tokens: EmailChangeTokenRepository;
  /** Makes the token of the link. */
  readonly tokenGenerator: TokenGenerator;
  /** Sends the link to the new address and the notice to the old one. */
  readonly notifier: Pick<EmailChangeNotifier, 'sendConfirmationEmail' | 'sendChangeRequestedNotice'>;
}

/** One request for a new address. */
export interface RequestEmailChangeInput {
  /** The signed-in person. */
  readonly userId: UserId;
  /** The address they want. */
  readonly newEmail: string;
  /** The password they entered with it. */
  readonly currentPassword: string;
  /** The request origin. */
  readonly context: RequestContext;
  /** Window in which failed entries of a password are counted together, in milliseconds. */
  readonly windowSizeMs: number;
}

/**
 * Starts the change of an email address: sends a link to the new address and tells the old one. It takes the current
 * password, so a browser that somebody left signed in is not enough to take the account.
 */
export class RequestEmailChangeUseCase {
  /**
   * @param dependencies - The accounts, links, checks and mails.
   */
  constructor(private readonly dependencies: RequestEmailChangeDependencies) {}

  /**
   * Checks the password, then sends the link if the address is free. Nobody is told whether it is: the answer, the
   * time it takes and the notice to the old address are the same when it is taken.
   *
   * @param input - Who wants which address, and the password.
   * @returns Success whether or not a link was sent, or an `InvalidPasswordError`, before the address is looked at.
   * @throws {NotificationDeliveryError} When the notifier refuses the confirmation message.
   */
  async execute(input: RequestEmailChangeInput): Promise<Result<undefined, InvalidPasswordError>> {
    const { userId, newEmail, currentPassword: password, context, windowSizeMs } = input;
    const user = await this.dependencies.users.findById(userId);
    const entry = { password, context, now: new Date(), windowSizeMs };
    if (user === null || (await checkAccountPassword(user, this.dependencies, entry)) === null) {
      return { success: false, error: new InvalidPasswordError('Current password is incorrect') };
    }

    const address = Email.create(newEmail);
    if (user.email.equals(address)) return { success: true, value: undefined };

    const startedAt = Date.now();
    try {
      // Before the address is looked up, so that nothing about the notice depends on what is found.
      await this.tellOldAddress(user);
      await this.issueToken(userId, address, newEmail);
    } finally {
      await waitOutDelay(startedAt, ADDRESS_CHECK_DELAY_MS);
    }
    return { success: true, value: undefined };
  }

  /** Tells the old address that a change was asked for. The change goes on when that fails. */
  private async tellOldAddress(user: User): Promise<void> {
    const { notifier, logger } = this.dependencies;
    try {
      await notifier.sendChangeRequestedNotice(user.email.value);
    } catch (error) {
      logger?.warn('failed to tell the old address about a requested email change', { error });
    }
  }

  /** Sends a confirmation link to the new address, or does nothing when somebody has it already. */
  private async issueToken(userId: UserId, address: Email, newEmail: string): Promise<void> {
    const { users, tokens, tokenGenerator, notifier } = this.dependencies;
    // Supersede any existing active token. Also when the address is taken: whether an earlier link still
    // works would tell.
    await tokens.deleteByUserId(userId);

    const existingUser = await users.findByEmail(address);
    if (existingUser) return;

    const tokenData = tokenGenerator.generatePasswordResetToken();
    const token = new EmailChangeToken(
      EmailChangeTokenId.create(randomUUID()),
      userId,
      tokenData.hashedToken,
      newEmail,
      tokenData.expiresAt,
      null,
    );
    await tokens.save(token);

    try {
      await notifier.sendConfirmationEmail(newEmail, tokenData.token);
    } catch (error) {
      throw new NotificationDeliveryError(error instanceof Error ? error : undefined);
    }
  }
}
