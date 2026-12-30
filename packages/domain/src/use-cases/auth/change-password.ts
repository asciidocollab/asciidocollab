import type { EndAgentGrant } from '../../services/end-agent-grant';
import { UserId } from '../../value-objects/ids/user-id';
import { UserRepository } from '../../ports/user/user.repository';
import { DomainError } from '../../errors/domain-error';
import { InvalidPasswordError } from '../../errors/auth/invalid-password';
import { PasswordReuseError } from '../../errors/auth/password-reuse';
import { ValidationError } from '../../errors/common/validation-error';
import { PasswordPolicy, validatePassword } from '../../value-objects/identity/password-policy';
import { Result } from '../../types/result';
import { PasswordHasher } from '../../services/password-hasher';
import { BreachChecker } from '../../services/breach-checker';
import { EmailChangeTokenRepository } from '../../ports/auth-tokens/email-change-token.repository';
import { PasswordResetTokenRepository } from '../../ports/auth-tokens/password-reset-token.repository';
import { SessionRepository } from '../../ports/user/session.repository';
import { AuthAttemptTelemetryRepository } from '../../ports/admin/auth-attempt-telemetry.repository';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { RequestContext } from '../../types/request-context';
import { Logger } from '../../ports/observability/logger';
import { checkAccountPassword } from './check-account-password';
import { recordAuditSuccess } from '../audit-recording';
import { AUDIT_AUTH_PASSWORD_CHANGED } from '../../audit-actions';

/** Result returned on successful password change. */
export interface ChangePasswordResult {
  /** The user whose password was changed. */
  userId: UserId;
}

/**
 * Changes a user's password after verifying the current password.
 *
 * Validates current password, validates new password against policy,
 * checks password history, checks for breached passwords, updates the hash,
 * rotates history, ends the user's other sessions and drops their pending email
 * changes and reset links: whoever knew the old password may be signed in on
 * one of the sessions, or have asked for another address.
 */
export class ChangePasswordUseCase {
  /**
   * @param userRepo - Repository for user persistence.
   * @param passwordHasher - Service for password hashing and verification.
   * @param passwordPolicy - Password policy to validate the new password against.
   * @param breachChecker - Service to check if a password appears in breach databases.
   * @param auditLogRepo - Repository the change is recorded in.
   * @param sessionRepo - Repository used to end the user's other sessions.
   * @param emailChanges - Repository the user's pending email changes are dropped from.
   * @param passwordResets - Repository the user's password-reset links are dropped from.
   * @param endAgentGrant - Revokes every agent grant of the user, closing streams and notifying them.
   * @param failedSignIns - Where a wrong current password is counted, as a failed sign-in is.
   * @param failedSignInWindowMs - Window in which failed entries are counted together, in milliseconds.
   * @param logger - Reports what could not be ended or recorded once the password was stored.
   */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly passwordPolicy: PasswordPolicy,
    private readonly breachChecker: BreachChecker,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly sessionRepo: SessionRepository,
    private readonly emailChanges: EmailChangeTokenRepository,
    private readonly passwordResets: PasswordResetTokenRepository,
    private readonly endAgentGrant: EndAgentGrant,
    private readonly failedSignIns: AuthAttemptTelemetryRepository,
    private readonly failedSignInWindowMs: number,
    private readonly logger?: Logger,
  ) {}

  /**
   * Changes the user's password.
   *
   * @param userId - The ID of the user changing their password.
   * @param currentPassword - The user's current plaintext password.
   * @param newPassword - The new plaintext password to set.
   * @param historyDepth - Maximum number of previous passwords to retain.
   * @param currentSessionId - The session the change is made from, the only one that stays signed in.
   * @param context - Where the request came from, for the audit entry.
   * @returns Success with userId, or a DomainError for validation failure, invalid password, or reuse.
   */
  async execute(
    userId: UserId,
    currentPassword: string,
    newPassword: string,
    historyDepth: number,
    currentSessionId: string,
    context?: RequestContext,
  ): Promise<Result<ChangePasswordResult, DomainError>> {
    const validationError = validatePassword(newPassword, this.passwordPolicy);
    if (validationError) {
      return { success: false, error: new ValidationError(validationError) };
    }

    const user = await this.userRepo.findById(userId);

    const entry = { password: currentPassword, context: context ?? {}, now: new Date(), windowSizeMs: this.failedSignInWindowMs };
    const { passwordHasher, failedSignIns, logger } = this;
    const currentHash = user && (await checkAccountPassword(user, { passwordHasher, failedSignIns, logger }, entry));
    if (!user || !currentHash) {
      return {
        success: false,
        error: new InvalidPasswordError('Current password is incorrect'),
      };
    }

    const isReused = await Promise.all(
      user.passwordHistory.map((hash) => this.passwordHasher.verify(hash, newPassword)),
    );
    // The history holds only the passwords before the current one, which was just checked.
    if (newPassword === currentPassword || isReused.some(Boolean)) {
      return {
        success: false,
        error: new PasswordReuseError('Cannot reuse recent passwords'),
      };
    }

    let breached = false;
    try {
      breached = await this.breachChecker.isBreached(newPassword);
    } catch {
      // Breach check failure is non-blocking - allow password change to proceed
    }

    if (breached) {
      return {
        success: false,
        error: new ValidationError('New password has been found in a data breach'),
      };
    }

    const newPasswordHash = await this.passwordHasher.hash(newPassword);
    const updatedHistory = [...user.passwordHistory, currentHash].slice(-historyDepth);

    const updatedUser = user.with({ passwordHash: newPasswordHash, passwordHistory: updatedHistory });
    // A changed password ends every other session, every agent's access, every pending email change and every reset
    // link: the old one may be how somebody signed in, let an agent in, or asked for another address. Ended before the
    // change is stored, so that a link in use at this moment does nothing, and a failure here can be retried with the
    // same password. When another change wins the save below, that was for nothing: people sign in and agents connect
    // again, and the address or link is asked for again, which is safer than any of them outliving the password.
    await this.emailChanges.deleteByUserId(userId);
    await this.passwordResets.deleteByUserId(userId);
    const origin = { actorId: userId, ...(context === undefined ? {} : { context }) };
    await this.endAgentGrant.revokeAllForUser(userId, 'PASSWORD_CHANGED', origin);
    await this.sessionRepo.deleteByUserId(userId, currentSessionId);
    if (!(await this.userRepo.saveChanges(user, updatedUser))) {
      return { success: false, error: new InvalidPasswordError('Current password is incorrect') };
    }
    // Again, for what was opened, asked for or let in between the two. The password is stored by now and the old one
    // no longer works, so the request cannot be repeated: a failure is logged and the rest still ends.
    await this.endLate('sessions', () => this.sessionRepo.deleteByUserId(userId, currentSessionId));
    await this.endLate('email changes', () => this.emailChanges.deleteByUserId(userId));
    await this.endLate('reset links', () => this.passwordResets.deleteByUserId(userId));
    await this.endLate('agent grants', () => this.endAgentGrant.revokeAllForUser(userId, 'PASSWORD_CHANGED', origin));

    // Best-effort: the password change already committed before the audit write, so an
    // audit-store failure must NOT surface as the result (the failure reason must stay
    // business-only). Swallowed but kept observable via the logger.
    await recordAuditSuccess(this.auditLogRepo, {
      actorId: userId,
      projectId: null,
      action: AUDIT_AUTH_PASSWORD_CHANGED,
      resourceType: 'User',
      resourceId: userId.value,
      context,
    }, this.logger);

    return {
      success: true,
      value: { userId: user.id },
    };
  }

  /** Ends what the old password opened while the new one was being stored; a failure is only logged. */
  private async endLate(what: string, end: () => Promise<unknown>): Promise<void> {
    try {
      await end();
    } catch (error) {
      this.logger?.warn('failed to end what was opened during a password change', { what, error });
    }
  }
}
