import { User } from '../../entities/user';
import { UserId } from '../../value-objects/ids/user-id';
import { displayNameProblem } from '../../value-objects/identity/display-name';
import { Email } from '../../value-objects/identity/email';
import { Timestamps } from '../../value-objects/common/timestamps';
import { EmailVerificationToken } from '../../entities/email-verification-token';
import { EmailVerificationTokenId } from '../../value-objects/ids/email-verification-token-id';
import { UserRepository } from '../../ports/user/user.repository';
import { SystemSettingRepository } from '../../ports/admin/system-setting.repository';
import { EmailVerificationTokenRepository } from '../../ports/auth-tokens/email-verification-token.repository';
import { AuditLogRepository } from '../../ports/admin/audit-log.repository';
import { Logger } from '../../ports/observability/logger';
import { RequestContext } from '../../types/request-context';
import { recordAuditSuccess } from '../audit-recording';
import { AUDIT_AUTH_REGISTERED } from '../../audit-actions';
import { DomainError } from '../../errors/domain-error';
import { ValidationError } from '../../errors/common/validation-error';
import { RegistrationClosedError } from '../../errors/auth/registration-closed';
import { PasswordPolicy, validatePassword } from '../../value-objects/identity/password-policy';
import { Result } from '../../types/result';
import { ADDRESS_CHECK_DELAY_MS } from '../../constants';
import { randomUUID } from 'crypto';
import { waitOutDelay } from './answer-evenly';
import { PasswordHasher } from '../../services/password-hasher';
import { BreachChecker } from '../../services/breach-checker';
import { CommonPasswordChecker } from '../../services/common-password-checker';
import { TokenGenerator } from '../../services/token-generator';
import { EmailVerificationNotifier } from '../../services/email-verification-notifier';

/** The first person to register, who becomes the administrator and is signed in. */
export interface FirstUserRegistered {
  /** Tells this case from the other. */
  isFirstUser: true;
  /** The newly created user's identifier. */
  userId: UserId;
  /** The stored hash of the new password, the evidence a session is created on. It never leaves the server. */
  passwordHash: string;
}

/**
 * An accepted self-registration. It says nothing else on purpose: whether an account was created or the
 * address already had one is for the owner of the address to learn, not for the caller.
 */
export interface SelfRegistrationAccepted {
  /** Tells this case from the other. */
  isFirstUser: false;
}

/** What a caller learns about an accepted registration. */
export type RegisterUserResult = FirstUserRegistered | SelfRegistrationAccepted;

/**
 * Handles both initial admin setup (first user) and open self-registration.
 * Renamed from RegisterUserUseCase for clarity.
 */
export class RegisterUseCase {
  /** Injects the repositories and services required to register a user. */
  constructor(
    private readonly userRepo: UserRepository,
    private readonly systemSettingRepo: SystemSettingRepository,
    private readonly emailVerificationTokenRepo: EmailVerificationTokenRepository,
    private readonly passwordPolicy: PasswordPolicy,
    private readonly commonPasswordChecker: CommonPasswordChecker,
    private readonly breachChecker: BreachChecker,
    private readonly passwordHasher: PasswordHasher,
    private readonly tokenGenerator: TokenGenerator,
    private readonly emailVerificationNotifier: EmailVerificationNotifier,
    private readonly auditLogRepo: AuditLogRepository,
    private readonly emailVerificationRequired: boolean,
    private readonly logger?: Logger,
  ) {}

  /**
   * Registers a new user, handling both first-user admin setup and open self-registration.
   *
   * @param email - The user's email address.
   * @param displayName - The display name chosen by the user.
   * @param password - The plaintext password to hash and store.
   * @param context - Request origin, recorded with the new account.
   * @returns Success, the same for a new address and one that has an account, or a domain error.
   */
  async execute(
    email: Email,
    displayName: string,
    password: string,
    context?: RequestContext,
  ): Promise<Result<RegisterUserResult, DomainError>> {
    const problem = displayNameProblem(displayName);
    if (problem) return { success: false, error: new ValidationError(problem) };

    const hasAny = await this.userRepo.hasAny();

    if (!hasAny) {
      // First-user path: create admin, auto-verified, auto-logged-in
      return this.registerFirstUser(email, displayName, password, context);
    }

    // Check open registration setting
    const openRegistration = await this.systemSettingRepo.get('openRegistration');
    if (openRegistration !== 'true') {
      return { success: false, error: new RegistrationClosedError() };
    }

    return this.registerSelfUser(email, displayName, password, context);
  }

  /** Hashes a password that may be used, or says why it may not. */
  private async hashAllowedPassword(password: string): Promise<Result<string, ValidationError>> {
    const problem = validatePassword(password, this.passwordPolicy);
    if (problem) return { success: false, error: new ValidationError(problem) };

    if (this.commonPasswordChecker.isCommon(password)) {
      return { success: false, error: new ValidationError('Password is too common') };
    }

    let breached = false;
    try { breached = await this.breachChecker.isBreached(password); } catch { /* non-blocking */ }
    if (breached) return { success: false, error: new ValidationError('Password has been found in a data breach') };

    return { success: true, value: await this.passwordHasher.hash(password) };
  }

  private async registerFirstUser(
    email: Email,
    displayName: string,
    password: string,
    context?: RequestContext,
  ): Promise<Result<RegisterUserResult, DomainError>> {
    const hashed = await this.hashAllowedPassword(password);
    if (!hashed.success) return hashed;
    const passwordHash = hashed.value;
    const userId = UserId.create(randomUUID());
    const user = new User(
      userId,
      email,
      displayName,
      passwordHash,
      [],
      null,
      null,
      true,
      new Timestamps(),
      true,
      'SELF_REGISTERED',
    );

    try {
      await this.userRepo.save(user);
    } catch (saveError) {
      try {
        if (await this.userRepo.hasAny()) {
          return { success: false, error: new RegistrationClosedError() };
        }
      } catch { /* propagate original */ }
      throw saveError;
    }

    await this.recordRegistered(userId, context);

    return { success: true, value: { isFirstUser: true, userId, passwordHash } };
  }

  private async registerSelfUser(
    email: Email,
    displayName: string,
    password: string,
    context?: RequestContext,
  ): Promise<Result<RegisterUserResult, DomainError>> {
    // Before the address is looked up, so that it happens in the same way for every address.
    const hashed = await this.hashAllowedPassword(password);
    if (!hashed.success) return hashed;

    const startedAt = Date.now();
    try {
      if (!(await this.userRepo.findByEmail(email))) {
        await this.createSelfUser(email, displayName, hashed.value, context);
      }
    } finally {
      await waitOutDelay(startedAt, ADDRESS_CHECK_DELAY_MS);
    }

    return { success: true, value: { isFirstUser: false } };
  }

  /**
   * Stores an unverified user, unless the address was just taken, and sends the link that verifies it if
   * that is required. An account that may be used without it is stored as unverified all the same, because
   * nobody proved the address.
   */
  private async createSelfUser(
    email: Email,
    displayName: string,
    passwordHash: string,
    context?: RequestContext,
  ): Promise<void> {
    const userId = UserId.create(randomUUID());
    const user = new User(
      userId,
      email,
      displayName,
      passwordHash,
      [],
      null,
      null,
      false,
      new Timestamps(),
      false,
      'SELF_REGISTERED',
    );

    try {
      await this.userRepo.save(user);
    } catch (error) {
      // Another registration for the address was faster, so this one is for a taken address.
      if (await this.userRepo.findByEmail(email)) return;
      throw error;
    }
    if (this.emailVerificationRequired) await this.sendVerificationLink(userId, email);

    await this.recordRegistered(userId, context);
  }

  /** Stores a token for a user who is stored already, then sends it, so that every link that arrives works. */
  private async sendVerificationLink(userId: UserId, email: Email): Promise<void> {
    const tokenData = this.tokenGenerator.generateEmailVerificationToken();
    await this.emailVerificationTokenRepo.save(new EmailVerificationToken(
      EmailVerificationTokenId.create(randomUUID()),
      userId,
      tokenData.hashedToken,
      tokenData.expiresAt,
      null,
      new Date(),
    ));

    try {
      await this.emailVerificationNotifier.sendVerificationEmail(email, tokenData.token);
    } catch {
      // Non-fatal: the user is stored and can ask for another link on /verify-email-required.
    }
  }

  /**
   * Records the account-creation audit event. Only called when a user is actually
   * persisted, so the write is best-effort: the account already exists and
   * cannot be un-created, so an audit-store failure must never turn a successful
   * registration into an error the caller cannot retry.
   */
  private async recordRegistered(userId: UserId, context?: RequestContext): Promise<void> {
    await recordAuditSuccess(
      this.auditLogRepo,
      {
        actorId: userId,
        projectId: null,
        action: AUDIT_AUTH_REGISTERED,
        resourceType: 'User',
        resourceId: userId.value,
        context,
      },
      this.logger,
    );
  }
}

// Backward-compatible alias for existing callers
export { RegisterUseCase as RegisterUserUseCase };
