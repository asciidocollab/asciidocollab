/** What separates words and addresses in a message; captured, so that splitting keeps it. */
const SEPARATORS = /([\s<>"'(),;:]+)/;

/** The fields nodemailer adds to an error that say what went wrong and never name a person. */
const CAUSE_FIELDS = ['code', 'command', 'responseCode'] as const;

/** Blanks everything in a text that looks like an email address. */
function withoutAddresses(text: string): string {
  return text.split(SEPARATORS).map((part) => (part.includes('@') ? '[Redacted]' : part)).join('');
}

/**
 * Says why a mail could not be delivered without naming its recipient, so it can be logged anywhere.
 *
 * The errors of a mail library carry the recipient in several fields and, in the answer of the mail server, in free
 * text. This one keeps the codes, which tell a refused recipient from a wrong password or an unreachable server.
 */
export class MailDeliveryError extends Error {
  readonly name = 'MailDeliveryError';

  private constructor(message: string, causes: object) {
    super(message);
    Object.assign(this, causes);
  }

  /**
   * Makes one from what a sender failed with.
   *
   * @param failure - What was thrown.
   * @returns The error to log and to throw on; the same one when it was made here before.
   */
  static from(failure: unknown): MailDeliveryError {
    if (failure instanceof MailDeliveryError) return failure;
    if (!(failure instanceof Error)) return new MailDeliveryError('The mail could not be sent', {});
    const fields = new Map<string, unknown>(Object.entries(failure));
    const causes = Object.fromEntries(CAUSE_FIELDS.filter((field) => fields.has(field)).map((field) => [field, fields.get(field)]));
    const answered = fields.has('response') || fields.has('responseCode');
    return new MailDeliveryError(
      answered ? 'The mail server refused the mail' : withoutAddresses(failure.message),
      causes,
    );
  }
}
