import { Email } from '@asciidocollab/domain';
import { limitMailPerAddress } from '../../src/lib/mail-per-address';
import { FixedWindowLimiter } from '../../src/plugins/agent-rate-limit';

afterEach(() => jest.restoreAllMocks());

describe('limitMailPerAddress', () => {
  it('counts each address by itself, whatever its capital letters', () => {
    const mayMail = limitMailPerAddress(1, 60_000);

    expect(mayMail(Email.create('ana@example.com'))).toBe(true);
    expect(mayMail(Email.create('ANA@example.com'))).toBe(false);
    expect(mayMail(Email.create('ben@example.com'))).toBe(true);
  });

  it('keeps no more of a long address than of a short one', () => {
    const hit = jest.spyOn(FixedWindowLimiter.prototype, 'hit');
    const mayMail = limitMailPerAddress(1, 60_000);

    mayMail(Email.create('a@example.com'));
    mayMail(Email.create(`${'a'.repeat(100_000)}@example.com`));

    const [short, long] = hit.mock.calls.map(([key]) => key);
    expect(long).toHaveLength(short.length);
    expect(long).not.toBe(short);
  });
});
