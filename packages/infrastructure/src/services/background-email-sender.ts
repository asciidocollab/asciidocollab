import pino from 'pino';
import type { EmailSender } from '@asciidocollab/domain';
import { MailDeliveryError } from './mail-delivery-error';

const logger = pino({ level: 'info' });

/** How long {@link BackgroundEmailSender.settled} waits; shorter than the shutdown of the API may take. */
const DEFAULT_SETTLE_LIMIT_MS = 5000;

/**
 * Hands mail to another sender without making the caller wait for its delivery.
 *
 * For mail whose sender must not see how long delivery takes or whether it works: when only some
 * requests send one, the wait would tell them apart, and a slow mail server would hold up the answer to
 * something that is already done. A failure is logged, without the recipient, and goes no further.
 */
export class BackgroundEmailSender implements EmailSender {
  private readonly underway = new Set<Promise<void>>();

  /**
   * @param inner - Delivers the mail.
   * @param settleLimitMs - How long to wait in `settled` for mail that is still on its way.
   */
  constructor(
    private readonly inner: EmailSender,
    private readonly settleLimitMs: number = DEFAULT_SETTLE_LIMIT_MS,
  ) {}

  /**
   * Starts sending a mail.
   *
   * @param to - The recipient email address.
   * @param subject - The email subject line.
   * @param html - The email body in HTML format.
   * @returns A promise that resolves at once, before the mail is delivered; it never rejects.
   */
  async send(to: string, subject: string, html: string): Promise<void> {
    const delivery = this.deliver(to, subject, html);
    this.underway.add(delivery);
    void delivery.then(() => this.underway.delete(delivery));
  }

  /**
   * Waits for the mail that is on its way, so that stopping the server does not lose it.
   *
   * @returns A promise that resolves when all of it was delivered or failed, or when the limit is reached.
   */
  async settled(): Promise<void> {
    if (this.underway.size === 0) return;
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(() => {
        logger.warn({ mails: this.underway.size }, 'Stopping without waiting any longer for mail to be delivered');
        resolve();
      }, this.settleLimitMs);
    });
    await Promise.race([Promise.all(this.underway), limit]);
    clearTimeout(timer);
  }

  private async deliver(to: string, subject: string, html: string): Promise<void> {
    try {
      await this.inner.send(to, subject, html);
    } catch (error) {
      logger.error({ err: MailDeliveryError.from(error), subject }, 'A mail could not be delivered');
    }
  }
}
