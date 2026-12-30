import type { UserRepository } from '../ports/user/user.repository';
import type { UserId } from '../value-objects/ids/user-id';

/** Whether this instance asks people to verify their email address; read at every check, so it may change. */
export interface EmailVerificationRequirement {
  /** True when an account with an unverified address may not be used. */
  readonly required: boolean;
}

/** What the agent of a person with an unverified address is told; the access itself stays as it is. */
export const OWNER_UNVERIFIED_DETAIL =
  'The person who granted this access has to confirm their email address first. Keep the tokens and try again later.';

/**
 * The one rule for agents whose person has an unverified email address: they do as much as that person may, which is
 * nothing while the instance requires verified addresses. No grant ends for it, so an agent continues once the
 * address is verified.
 */
export class AgentOwnerVerification {
  /**
   * @param users - Where the person's address is looked up, afresh each time.
   * @param requirement - Whether an unverified address is in the way at all.
   */
  constructor(
    private readonly users: Pick<UserRepository, 'findById'>,
    private readonly requirement: EmailVerificationRequirement,
  ) {}

  /**
   * Tells whether an agent has to wait for its person to verify their address.
   *
   * @param ownerId - The person who granted the access.
   * @returns True while verification is required and the address is unverified, or the person is gone.
   * @throws {Error} Only on a storage failure.
   */
  async isMissing(ownerId: UserId): Promise<boolean> {
    if (!this.requirement.required) return false;
    const owner = await this.users.findById(ownerId);
    return owner?.emailVerified !== true;
  }
}
