import { DomainError } from '../domain-error';

/** Returned when a file could not be written after others had got the new name: the rename can be repeated for the rest. */
export class RenameInterruptedError extends DomainError {
  readonly name = 'RenameInterruptedError';

  /**
   * @param cause - What went wrong with the file.
   */
  constructor(public readonly cause: Error) {
    super('The rename stopped before it reached every file. Try again to go on.');
  }
}
