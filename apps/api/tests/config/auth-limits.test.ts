import { createConfig } from '../../src/config/schema';

const LIMITS = [
  'ASCIIDOCOLLAB_AUTH_LOGIN_RATE_LIMIT_MAX',
  'ASCIIDOCOLLAB_AUTH_LOGIN_RATE_LIMIT_WINDOW',
  'ASCIIDOCOLLAB_AUTH_PASSWORD_RESET_ADDRESS_RATE_LIMIT_MAX',
  'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_REQUEST_RATE_LIMIT_MAX',
  'ASCIIDOCOLLAB_AUTH_EMAIL_CHANGE_REQUEST_RATE_LIMIT_WINDOW',
  'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_ADDRESS_RATE_LIMIT_MAX',
];

describe('limits on passwords and mails', () => {
  const environment = { ...process.env };

  beforeEach(() => {
    process.env.ASCIIDOCOLLAB_AUTH_SESSION_SECRET = 'a'.repeat(64);
    process.env.ASCIIDOCOLLAB_DATABASE_URL = 'postgresql://localhost/test';
  });
  afterEach(() => { process.env = { ...environment }; });

  /** What the check of the configuration says about one setting, or nothing when it is fine. */
  function problemWith(name: string, value: string): string {
    process.env[name] = value;
    try {
      createConfig().validate();
      return '';
    } catch (error) {
      return String(error).split('\n').filter((line) => line.includes('must be an integer >= 1')).join('\n');
    }
  }

  it.each(LIMITS.flatMap((name) => [[name, '0'], [name, '-1']]))('refuses %s set to %s', (name, value) => {
    expect(problemWith(name, value)).toContain(`got ${value}`);
  });

  it.each(LIMITS)('takes 1 for %s', (name) => {
    expect(problemWith(name, '1')).toBe('');
  });
});
