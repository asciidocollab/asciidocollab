import { EmailChangeToken } from '../../entities/email-change-token';
import { EmailChangeTokenId } from '../../value-objects/ids/email-change-token-id';
import { UserId } from '../../value-objects/ids/user-id';
import { Email } from '../../value-objects/identity/email';
import { UserRepository } from '../../ports/user/user.repository';
import { EmailChangeTokenRepository } from '../../ports/auth-tokens/email-change-token.repository';
import { TokenGenerator } from '../../services/token-generator';
import { EmailChangeNotifier } from '../../services/email-change-notifier';
import { Result } from '../../types/result';
import { NotificationDeliveryError } from '../../errors/common/notification-delivery';
import { randomUUID } from 'crypto';
import { ADDRESS_CHECK_DELAY_MS } from '../../constants';
import { waitOutDelay } from './answer-evenly';

/** Initiates an email address change by issuing a confirmation token and notifying the user. */
export class RequestEmailChangeUseCase {
  /**
   * @param userRepo - Repository for user lookups.
   * @param tokenRepo - Repository for email change token persistence.
   * @param tokenGenerator - Service for token generation.
   * @param notifier - Notifier responsible for sending the confirmation message.
   */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly tokenRepo: EmailChangeTokenRepository,
    private readonly tokenGenerator: TokenGenerator,
    private readonly notifier: EmailChangeNotifier,
  ) {}

  /**
   * Validates the new email and creates a confirmation token if available. Takes the same time when it is not.
   *
   * @param userId - The authenticated user requesting the change.
   * @param newEmail - The desired new email address.
   * @returns Always returns success to prevent enumeration.
   * @throws {NotificationDeliveryError} When the notifier refuses the confirmation message.
   */
  async execute(userId: UserId, newEmail: string): Promise<Result<undefined, Error>> {
    const currentUser = await this.userRepo.findById(userId);

    if (!currentUser) return { success: true, value: undefined };

    const address = Email.create(newEmail);
    if (currentUser.email.equals(address)) {
      return { success: true, value: undefined };
    }

    const startedAt = Date.now();
    try {
      await this.issueToken(userId, address, newEmail);
    } finally {
      await waitOutDelay(startedAt, ADDRESS_CHECK_DELAY_MS);
    }
    return { success: true, value: undefined };
  }

  /** Sends a confirmation link to the new address, or does nothing when somebody has it already. */
  private async issueToken(userId: UserId, address: Email, newEmail: string): Promise<void> {
    // Supersede any existing active token. Also when the address is taken: whether an earlier link still
    // works would tell.
    await this.tokenRepo.deleteByUserId(userId);

    const existingUser = await this.userRepo.findByEmail(address);
    if (existingUser) return;

    const tokenData = this.tokenGenerator.generatePasswordResetToken();
    const token = new EmailChangeToken(
      EmailChangeTokenId.create(randomUUID()),
      userId,
      tokenData.hashedToken,
      newEmail,
      tokenData.expiresAt,
      null,
    );
    await this.tokenRepo.save(token);

    try {
      await this.notifier.sendConfirmationEmail(newEmail, tokenData.token);
    } catch (error) {
      throw new NotificationDeliveryError(error instanceof Error ? error : undefined);
    }
  }
}
