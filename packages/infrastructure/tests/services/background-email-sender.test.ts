import type { EmailSender } from '@asciidocollab/domain';
import { BackgroundEmailSender } from '../../src/services/background-email-sender';

/** A mail server whose answers the test gives. */
class HeldEmailSender implements EmailSender {
  readonly sent: string[] = [];
  readonly answers: { deliver: () => void; fail: (error: Error) => void }[] = [];

  send(to: string, subject: string, html: string): Promise<void> {
    this.sent.push(`${to}|${subject}|${html}`);
    return new Promise((resolve, reject) => {
      this.answers.push({ deliver: resolve, fail: reject });
    });
  }
}

describe('BackgroundEmailSender', () => {
  it('returns before the mail is delivered', async () => {
    const inner = new HeldEmailSender();

    await new BackgroundEmailSender(inner).send('ana@example.com', 'Hello', '<p>Hi</p>');

    expect(inner.sent).toEqual(['ana@example.com|Hello|<p>Hi</p>']);
  });

  it.each([
    ['rejects', (): Promise<void> => Promise.reject(new Error('no server'))],
    ['throws', (): Promise<void> => { throw new Error('no server'); }],
  ])('goes on when the sender behind it %s', async (_how, send) => {
    const sender = new BackgroundEmailSender({ send });

    await expect(sender.send('ana@example.com', 'Hello', '')).resolves.toBeUndefined();
    await expect(sender.settled()).resolves.toBeUndefined();
  });

  it('settles once every mail was delivered or failed', async () => {
    const inner = new HeldEmailSender();
    const sender = new BackgroundEmailSender(inner);
    await sender.send('ana@example.com', 'One', '');
    await sender.send('rui@example.com', 'Two', '');
    const settled = jest.fn();
    const waiting = sender.settled().then(settled);

    inner.answers[0].deliver();
    await new Promise((resolve) => setImmediate(resolve));
    expect(settled).not.toHaveBeenCalled();

    inner.answers[1].fail(new Error('refused'));
    await waiting;
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it('settles at once when nothing is on its way', async () => {
    const inner = new HeldEmailSender();
    const sender = new BackgroundEmailSender(inner);
    await sender.send('ana@example.com', 'One', '');
    inner.answers[0].deliver();
    await sender.settled();

    await expect(sender.settled()).resolves.toBeUndefined();
  });

  it('gives up on a mail server that does not respond', async () => {
    const sender = new BackgroundEmailSender(new HeldEmailSender(), 20);
    await sender.send('ana@example.com', 'One', '');

    await expect(sender.settled()).resolves.toBeUndefined();
  });
});
