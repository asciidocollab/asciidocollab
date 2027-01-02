import { warnWithoutNamedProxy } from '../../src/bootstrap/warn-without-named-proxy';
import { createConfig } from '../../src/config/schema';

/** The warnings of a server that starts with these settings; without any, one in production that names no proxy. */
function warningsWith(settings: { env?: string; trustProxy?: boolean | string[]; secure?: boolean }) {
  const config = createConfig().getProperties();
  const warn = jest.fn();
  warnWithoutNamedProxy(
    {
      env: settings.env ?? 'production',
      api: { ...config.api, trustProxy: settings.trustProxy ?? false },
      auth: { ...config.auth, session: { ...config.auth.session, secure: settings.secure ?? true } },
    },
    { warn },
  );
  return warn.mock.calls;
}

describe('the warning that no proxy is named', () => {
  it('names the variable to set', () => {
    expect(warningsWith({})).toEqual([[expect.stringContaining('ASCIIDOCOLLAB_API_TRUST_PROXY')]]);
  });

  it.each([
    ['in development', { env: 'development' }],
    ['when a proxy is named', { trustProxy: ['172.16.103.2'] }],
    ['when every caller is believed', { trustProxy: true }],
    ['when people sign in over plain HTTP', { secure: false }],
  ])('stays away %s', (_case, settings) => {
    expect(warningsWith(settings)).toEqual([]);
  });
});
