import { createConfig } from '../../src/config/schema';

const VARIABLE = 'ASCIIDOCOLLAB_AUTH_EMAIL_VERIFICATION_REQUIRED';

describe('whether email addresses have to be verified', () => {
  afterEach(() => {
    delete process.env[VARIABLE];
  });

  it('is required unless told otherwise', () => {
    expect(createConfig().get('auth.emailVerification.required')).toBe(true);
  });

  it.each([['false', false], ['true', true]])('reads %s from the environment', (value, required) => {
    process.env[VARIABLE] = value;

    expect(createConfig().get('auth.emailVerification.required')).toBe(required);
  });
});
