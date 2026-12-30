import type { EndAgentGrant } from '../../services/end-agent-grant';
import type { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';
import { UserRepository } from '../../ports/user/user.repository';
import { EmailChangeTokenRepository } from '../../ports/auth-tokens/email-change-token.repository';
import { SessionRepository } from '../../ports/user/session.repository';
import { PasswordResetTokenRepository } from '../../ports/auth-tokens/password-reset-token.repository';
import { DomainError } from '../../errors/domain-error';
import { InvalidTokenError } from '../../errors/auth/invalid-token';
import { PasswordReuseError } from '../../errors/auth/password-reuse';
import { ValidationError } from '../../errors/common/validation-error';
import { PasswordPolicy, validatePassword } from '../../value-objects/identity/password-policy';
import { Result } from '../../types/result';
import { PasswordHasher } from '../../services/password-hasher';
import { TokenGenerator } from '../../services/token-generator';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { RequestContext } from '../../types/request-context';
import { Logger } from '../../ports/observability/logger';
import { recordAuditSuccess } from '../audit-recording';
import { AUDIT_AUTH_PASSWORD_RESET } from '../../audit-actions';

/** Result returned on successful password reset. */
export interface ResetPasswordResult {
  /** The user whose password was reset. */
  userId: UserId;
}

/**
 * Resets a user's password using a valid reset token.
 *
 * Validates the token, validates the new password against policy,
 * checks password history, updates the password, ends every session of the
 * user, and drops their pending email changes and every reset link. The link was sent to the user's address, so
 * the address counts as verified from then on: its owner gets the account even
 * when somebody else registered it.
 */
export class ResetPasswordUseCase {
  /**
   * @param userRepo - Repository for user persistence.
   * @param tokenRepo - Repository for password reset token persistence.
   * @param passwordHasher - Service for password hashing and verification.
   * @param tokenGenerator - Service for token generation and hashing.
   * @param passwordPolicy - Password policy to validate the new password against.
   * @param auditLogRepo - Repository the reset is recorded in.
   * @param sessionRepo - Repository used to end the user's sessions.
   * @param emailChanges - Repository the user's pending email changes are dropped from.
   * @param endAgentGrant - Revokes every agent grant of the user, closing streams and notifying them.
   * @param logger - Reports an audit entry that could not be written.
   */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly tokenRepo: PasswordResetTokenRepository,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenGenerator: TokenGenerator,
    private readonly passwordPolicy: PasswordPolicy,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly sessionRepo: SessionRepository,
    private readonly emailChanges: EmailChangeTokenRepository,
    private readonly endAgentGrant: EndAgentGrant,
    private readonly logger?: Logger,
  ) {}

  /**
   * Resets the user's password using the provided token.
   *
   * @param rawToken - The raw reset token from the user.
   * @param newPassword - The new plaintext password to set.
   * @param historyDepth - Maximum number of previous passwords to retain.
   * @returns Success with userId, or a DomainError for validation failure or invalid/expired tokens.
   */
  async execute(
    rawToken: string,
    newPassword: string,
    historyDepth: number,
    context?: RequestContext,
  ): Promise<Result<ResetPasswordResult, DomainError>> {
    const validationError = validatePassword(newPassword, this.passwordPolicy);
    if (validationError) {
      return { success: false, error: new ValidationError(validationError) };
    }

    const tokenHash = this.tokenGenerator.hashToken(rawToken);
    const resetToken = await this.tokenRepo.findByTokenHash(tokenHash);

    if (!resetToken) {
      return {
        success: false,
        error: new InvalidTokenError('Invalid or expired reset token'),
      };
    }

    const user = await this.userRepo.findById(UserId.create(resetToken.userId.value));

    if (!user || !user.passwordHash) {
      return {
        success: false,
        error: new InvalidTokenError('Invalid or expired reset token'),
      };
    }

    // The account has this password already when a reset whose clean-up failed is repeated. Password and history then
    // stay as they are, so that it can be repeated until the clean-up is done.
    const isRepeat = await this.passwordHasher.verify(user.passwordHash, newPassword);
    if (!isRepeat && (await this.isInHistory(user, newPassword))) {
      return {
        success: false,
        error: new PasswordReuseError('Cannot reuse recent passwords'),
      };
    }

    const newPasswordFields = isRepeat
      ? {}
      : {
          passwordHash: await this.passwordHasher.hash(newPassword),
          passwordHistory: [...user.passwordHistory, user.passwordHash].slice(-historyDepth),
        };
    const updatedUser = user.with({ ...newPasswordFields, emailVerified: true });
    // Whoever was signed in before may have asked for another address; the account must not move there now. Dropped
    // before the password is stored, so that none outlives it, and again below for one asked for in between.
    await this.emailChanges.deleteByUserId(user.id);
    if (!(await this.tokenRepo.savePassword(resetToken, user, updatedUser))) {
      return { success: false, error: new InvalidTokenError('Invalid or expired reset token') };
    }
    // Best-effort: the reset already committed, so an audit-store failure must NOT surface as the result (the failure
    // reason must stay business-only). Swallowed but kept observable via the logger. First of all, so that the reset is
    // on record when something below fails.
    await recordAuditSuccess(this.auditLogRepo, {
      actorId: user.id,
      projectId: null,
      action: AUDIT_AUTH_PASSWORD_RESET,
      resourceType: 'User',
      resourceId: user.id.value,
      context,
    }, this.logger);

    // Before the link is ended, so that a failure here, which is told to the person, can be repeated with it.
    await this.sessionRepo.deleteByUserId(user.id);
    await this.emailChanges.deleteByUserId(user.id);
    await this.endAgentGrant.revokeAllForUser(user.id, 'PASSWORD_RESET', { actorId: user.id, ...(context === undefined ? {} : { context }) });

    await this.tokenRepo.deleteByUserId(user.id);

    return {
      success: true,
      value: { userId: user.id },
    };
  }

  /** Tells whether the account had this password before. */
  private async isInHistory(user: User, password: string): Promise<boolean> {
    const matches = await Promise.all(user.passwordHistory.map((hash) => this.passwordHasher.verify(hash, password)));
    return matches.some(Boolean);
  }
}
