import type { EmailSender, EmailChangeNotifier } from '@asciidocollab/domain';

/** Subject and HTML body of a mail. */
export interface MailTemplate {
  /** The subject line. */
  readonly subject: string;
  /** The HTML body. */
  readonly html: string;
}

/** Sends the mails about an email change via the injected EmailSender. */
export class SmtpEmailChangeNotifier implements EmailChangeNotifier {
  /**
   * @param emailSender - The email delivery service.
   * @param confirmation - What the new address gets; `{token}` in the body is replaced by the token.
   * @param requested - What the old address gets when a change is asked for.
   * @param changed - What the old address gets once the change is confirmed.
   */
  constructor(
    private readonly emailSender: EmailSender,
    private readonly confirmation: MailTemplate,
    private readonly requested: MailTemplate,
    private readonly changed: MailTemplate,
  ) {}

  /**
   * Sends an email change confirmation email with the raw token embedded in the link.
   *
   * @param to - The new (pending) email address to confirm.
   * @param rawToken - The unhashed confirmation token.
   * @returns A promise that resolves when the email is sent.
   */
  async sendConfirmationEmail(to: string, rawToken: string): Promise<void> {
    const html = this.confirmation.html.replaceAll('{token}', rawToken);
    await this.emailSender.send(to, this.confirmation.subject, html);
  }

  /**
   * Tells the old address that a change was asked for. The body holds nothing that a person entered.
   *
   * @param to - The address the account has.
   * @returns A promise that resolves when the email is sent.
   */
  async sendChangeRequestedNotice(to: string): Promise<void> {
    await this.emailSender.send(to, this.requested.subject, this.requested.html);
  }

  /**
   * Tells the old address that the account has another one now. The body holds nothing that a person entered.
   *
   * @param to - The address the account had.
   * @returns A promise that resolves when the email is sent.
   */
  async sendChangedNotice(to: string): Promise<void> {
    await this.emailSender.send(to, this.changed.subject, this.changed.html);
  }
}
