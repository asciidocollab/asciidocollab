import type { EmailVerificationTokenRepository } from '../../ports/auth-tokens/email-verification-token.repository';
import type { InvalidPasswordError } from '../../errors/auth/invalid-password';
import type { InvalidTokenError } from '../../errors/auth/invalid-token';
import type { Result } from '../../types/result';
import { AUDIT_AUTH_SIGNED_IN } from '../../audit-actions';
import { AuditLog } from '../../entities/audit-log';
import { AuditLogId } from '../../value-objects/ids/audit-log-id';
import { recordAuditSuccess } from '../audit-recording';
import type { LoginResult } from './login';
import {
  checkLinkAndPassword,
  unusableLink,
  type LinkConfirmationDependencies,
  type LinkConfirmationInput,
} from './check-link-and-password';
import { randomUUID } from 'crypto';

/** What verifying an address reads, changes and records. */
export interface VerifyEmailDependencies extends LinkConfirmationDependencies {
  /** The links people were sent. */
  readonly tokens: EmailVerificationTokenRepository;
}

/**
 * Verifies the address of an account for a person who has both the link that was sent there and the password of the
 * account. The link alone is not enough: somebody else may have registered the address, and then the owner of the
 * address must not activate an account whose password somebody else knows. With both, the person may be signed in,
 * which is recorded here; the caller creates the session.
 */
export class VerifyEmailUseCase {
  /**
   * @param dependencies - The accounts, links, checks and records.
   */
  constructor(private readonly dependencies: VerifyEmailDependencies) {}

  /**
   * Verifies the address, which uses up all of the user's links. A wrong password uses up nothing.
   *
   * @param input - The token and password, and where they came from.
   * @returns What a session is created from; an `InvalidTokenError` for a link that is unknown, used or expired, or
   *   whose account changed in between; or an `InvalidPasswordError`, which only somebody with a good link gets.
   * @throws {Error} Only on a storage failure; the same link can be used again then.
   */
  async execute(input: LinkConfirmationInput): Promise<Result<LoginResult, InvalidTokenError | InvalidPasswordError>> {
    const { users, tokens, auditLog, logger } = this.dependencies;
    const checked = await checkLinkAndPassword((hash) => tokens.findByTokenHash(hash), this.dependencies, input);
    if (!checked.success) return checked;
    const { user, passwordHash } = checked.value;

    if (!user.emailVerified) {
      if (!(await users.saveChanges(user, user.with({ emailVerified: true })))) return { success: false, error: unusableLink() };
      await auditLog.save(new AuditLog(
        AuditLogId.create(randomUUID()),
        user.id,
        null,
        'auth.email_verified',
        'User',
        user.id.value,
      ));
    }

    // This link and every other one the user was sent. Last, so that a failure above can be retried with
    // the same link.
    await tokens.deleteByUserId(user.id);

    await recordAuditSuccess(
      auditLog,
      { actorId: user.id, projectId: null, action: AUDIT_AUTH_SIGNED_IN, resourceType: 'User', resourceId: user.id.value, context: input.context },
      logger,
    );
    return { success: true, value: { userId: user.id.value, emailVerified: true, isAdmin: user.isAdmin, passwordHash } };
  }
}
