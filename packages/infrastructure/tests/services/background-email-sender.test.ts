import type { EmailSender } from '@asciidocollab/domain';
import { BackgroundEmailSender } from '../../src/services/background-email-sender';

// Mock pino so the module-scope logger can be read without writing to stdout.
jest.mock('pino', () => {
  const [info, error, debug, warn] = [jest.fn(), jest.fn(), jest.fn(), jest.fn()];
  return { __esModule: true, default: () => ({ info, error, debug, warn }), __info: info, __error: error, __debug: debug };
});

const pinoMock = jest.requireMock('pino');
/** Everything written to the log so far, as text. */
const logged = (): string => JSON.stringify(
  [pinoMock.__info, pinoMock.__error, pinoMock.__debug].flatMap((log: jest.Mock) => log.mock.calls),
  (_key, value: unknown) => (value instanceof Error ? { ...value, message: value.message, stack: value.stack } : value),
);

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

  it('logs why a mail failed without naming the recipient', async () => {
    const failure = Object.assign(new Error('550 <ana@example.com> unknown'), { code: 'EENVELOPE', responseCode: 550, rejected: ['ana@example.com'] });
    const sender = new BackgroundEmailSender({ send: () => Promise.reject(failure) });

    await sender.send('ana@example.com', 'Hello', '');
    await sender.settled();

    expect(logged()).toMatch(/"Hello"/);
    expect(logged()).toMatch(/"EENVELOPE"/);
    expect(logged()).not.toMatch(/ana@example/);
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
