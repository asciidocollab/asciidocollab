import { AuthAttemptTelemetryRepository } from '../../ports/admin/auth-attempt-telemetry.repository';
import { AUTH_ATTEMPT_FAILED_SIGN_IN } from '../../entities/auth-attempt-telemetry';
import type { Logger } from '../../ports/observability/logger';
import { AuthAttemptDetails, recordAuthAttempt } from './record-auth-attempt';

export { UNKNOWN_IP } from './record-auth-attempt';

/** Input for recording a failed sign-in attempt as coalesced telemetry. */
export type RecordFailedSignInInputDto = AuthAttemptDetails;

/**
 * Records a failed sign-in as account-existence-neutral, coalesced telemetry
 * A thin specialization of {@link recordAuthAttempt} that
 * pins the `failed_sign_in` event type.
 */
export class RecordFailedSignInUseCase {
  /**
   * @param repo - Account-security telemetry repository.
   */
  constructor(private readonly repo: AuthAttemptTelemetryRepository) {}

  /**
   * Coalesces the failed attempt into its tumbling-window bucket.
   *
   * @param input - The attempt details.
   */
  async execute(input: RecordFailedSignInInputDto): Promise<void> {
    await recordAuthAttempt(this.repo, AUTH_ATTEMPT_FAILED_SIGN_IN, input);
  }
}

/**
 * Counts a wrong password of a known account as a failed sign-in. A failure to do so is only logged, so it never
 * changes what the person is told.
 *
 * @param repo - Account-security telemetry repository.
 * @param input - Whose password was entered, from where and when.
 * @param logger - Sink for a record that failed.
 * @returns Resolves once recorded or logged.
 */
export async function recordFailedPasswordEntry(
  repo: AuthAttemptTelemetryRepository,
  input: RecordFailedSignInInputDto,
  logger?: Logger,
): Promise<void> {
  try {
    await new RecordFailedSignInUseCase(repo).execute(input);
  } catch (error) {
    logger?.warn('failed to record a failed password entry', { error });
  }
}
