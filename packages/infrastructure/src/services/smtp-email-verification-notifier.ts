import type { EmailSender, EmailVerificationNotifier, Email } from '@asciidocollab/domain';

/** Who delivers which mail of the `SmtpEmailVerificationNotifier`. */
export interface EmailVerificationSenders {
  /** Sends the first mail; must not wait for its delivery. */
  readonly verification: EmailSender;
  /** Sends another one on request; waits, because the earlier link is kept when this fails. */
  readonly resend: EmailSender;
}

/** SMTP-backed implementation of the `EmailVerificationNotifier` interface. */
export class SmtpEmailVerificationNotifier implements EmailVerificationNotifier {
  /** Creates a new SmtpEmailVerificationNotifier with its email templates. */
  constructor(
    private readonly senders: EmailVerificationSenders,
    private readonly verifySubject: string,
    private readonly verifyHtmlTemplate: string,
    private readonly resendSubject: string,
    private readonly resendHtmlTemplate: string,
  ) {}

  /** Sends the initial verification email with a token-embedded link. */
  async sendVerificationEmail(recipientEmail: Email, rawToken: string): Promise<void> {
    const html = this.verifyHtmlTemplate.replaceAll('{token}', rawToken);
    await this.senders.verification.send(recipientEmail.value, this.verifySubject, html);
  }

  /** Sends a resend-verification email with a fresh token-embedded link. */
  async sendResendVerificationEmail(recipientEmail: Email, rawToken: string): Promise<void> {
    const html = this.resendHtmlTemplate.replaceAll('{token}', rawToken);
    await this.senders.resend.send(recipientEmail.value, this.resendSubject, html);
  }
}
