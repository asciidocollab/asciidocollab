import type { UserId } from '../../value-objects/ids/user-id';
import { Email } from '../../value-objects/identity/email';
import type { EmailChangeTokenRepository } from '../../ports/auth-tokens/email-change-token.repository';
import type { InvalidPasswordError } from '../../errors/auth/invalid-password';
import type { InvalidTokenError } from '../../errors/auth/invalid-token';
import type { Result } from '../../types/result';
import { recordAuditSuccess } from '../audit-recording';
import { AUDIT_AUTH_EMAIL_CHANGED } from '../../audit-actions';
import {
  checkLinkAndPassword,
  unusableLink,
  type LinkConfirmationDependencies,
  type LinkConfirmationInput,
} from './check-link-and-password';

/** The value returned on successful email confirmation. */
export interface ConfirmEmailChangeResult {
  /** The ID of the user whose email was updated. */
  userId: UserId;
  /** The email address the account had before the change (for audit before/after). */
  previousEmail: string;
  /** The new email address that was confirmed. */
  newEmail: string;
}

/** What confirming a new address reads, changes and records. */
export interface ConfirmEmailChangeDependencies extends LinkConfirmationDependencies {
  /** The links people were sent to their new address. */
  readonly tokens: EmailChangeTokenRepository;
}

/**
 * Gives an account a new email address, for a person who has both the link that was sent there and the password of
 * the account. The link alone is not enough: a mistyped address belongs to somebody else, and programs that check
 * mail open links.
 */
export class ConfirmEmailChangeUseCase {
  /**
   * @param dependencies - The accounts, links, checks and records.
   */
  constructor(private readonly dependencies: ConfirmEmailChangeDependencies) {}

  /**
   * Stores the new address, which counts as verified, and uses the link up. The password-reset links of the user
   * end, as they were sent to the old address. A link that was dropped meanwhile, by a new password for example,
   * changes nothing, and neither does one whose account got another password after it was checked.
   *
   * @param input - The token and password, and where they came from.
   * @returns The old and the new address; an `InvalidTokenError` for a link that cannot be used; or an
   *   `InvalidPasswordError`, which only somebody with a good link gets.
   * @throws {Error} On a storage failure, or when somebody else has the address by now.
   */
  async execute(input: LinkConfirmationInput): Promise<Result<ConfirmEmailChangeResult, InvalidTokenError | InvalidPasswordError>> {
    const { tokens, auditLog, logger } = this.dependencies;
    const checked = await checkLinkAndPassword((hash) => tokens.findByTokenHash(hash), this.dependencies, input);
    if (!checked.success) return checked;
    const { link, user } = checked.value;

    const updatedUser = user.with({ email: Email.create(link.pendingEmail), emailVerified: true });
    if (!(await tokens.confirm(link, new Date(), user, updatedUser))) return { success: false, error: unusableLink() };

    // The address is stored from here on, so nothing below may fail the request.
    const previousEmail = user.email.value;
    const newEmail = link.pendingEmail;

    // Best-effort: the email change already committed and the token is single-use, so an
    // audit-store failure must NOT surface as the result (the failure reason must stay
    // business-only). Swallowed but kept observable via the logger.
    await recordAuditSuccess(auditLog, {
      actorId: user.id,
      projectId: null,
      action: AUDIT_AUTH_EMAIL_CHANGED,
      resourceType: 'User',
      resourceId: user.id.value,
      metadata: { previousEmail, newEmail },
      context: input.context,
    }, logger);

    return { success: true, value: { userId: user.id, previousEmail, newEmail } };
  }
}
