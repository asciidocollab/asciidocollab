import { DomainError } from '../domain-error';

/**
 * Returned when the live side could not be reached for a call that changes nothing, or refused a
 * write before running it: either way nothing happened and the caller may retry.
 */
export class CollaborativeDocumentUnavailableError extends DomainError {
  readonly name = 'CollaborativeDocumentUnavailableError';

  /** @param options - Carries what it failed with as `cause`, for the log. */
  constructor(options?: ErrorOptions) {
    super('The live document service is unavailable', options);
  }
}
