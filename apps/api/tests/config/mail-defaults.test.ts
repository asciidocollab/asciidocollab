import path from 'node:path';
import { getConfig, loadConfig } from '../../src/config';
import { DEFAULT_MAILS } from '../../src/config/mail-defaults';
import { mailHtml } from '../../src/config/mail-html';
import { setupTestEnvironment } from '../helpers/test-environment';

const MAILS = Object.entries(DEFAULT_MAILS);

function linksIn(html: string): string[] {
  return [...html.matchAll(/href="([^"]*)"/g)].map(([, address]) => address);
}

describe('the mails we send', () => {
  it.each(MAILS)('%s loads nothing and runs nothing', (_name, html) => {
    expect(html).not.toMatch(/<img|<script|<link|url\(|src=/i);
    expect(linksIn(html).every((address) => address.startsWith('{frontendUrl}'))).toBe(true);
  });

  it.each([
    ['invitation', '{frontendUrl}/accept-invite?token={token}'],
    ['confirmAddress', '{frontendUrl}/verify-email?token={token}'],
    ['resetPassword', '{frontendUrl}/reset-password?token={token}'],
    ['confirmNewAddress', '{frontendUrl}/email-confirm?token={token}'],
    ['passwordChanged', '{frontendUrl}/forgot-password'],
    ['addressChangeRequested', '{frontendUrl}/forgot-password'],
  ] as const)('%s has a button and shows its address in full', (name, address) => {
    expect(linksIn(DEFAULT_MAILS[name]).filter((link) => link === address)).toHaveLength(2);
    expect(DEFAULT_MAILS[name]).toContain(`>${address}</a>`);
  });

  it('offers no reset once the account has another address, because it would not help', () => {
    expect(linksIn(DEFAULT_MAILS.addressChanged)).toEqual(['{frontendUrl}']);
  });

  it.each(['passwordChanged', 'addressChangeRequested', 'addressChanged'] as const)('%s holds no token', (name) => {
    expect(DEFAULT_MAILS[name]).not.toContain('{token}');
  });

  it('is what the server sends with the configuration files we ship', () => {
    setupTestEnvironment();
    process.env.ASCIIDOCOLLAB_GIT_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32).toString('base64');
    loadConfig(path.resolve(__dirname, '../../config'));
    const { auth } = getConfig();

    expect(auth.invitation.htmlTemplate).toBe(DEFAULT_MAILS.invitation);
    expect(auth.emailVerification.htmlTemplate).toBe(DEFAULT_MAILS.confirmAddress);
    expect(auth.emailVerification.resendHtmlTemplate).toBe(DEFAULT_MAILS.confirmAddress);
    expect(auth.email.templates.resetRequest.html).toBe(DEFAULT_MAILS.resetPassword);
    expect(auth.email.templates.passwordChanged.html).toBe(DEFAULT_MAILS.passwordChanged);
    expect(auth.email.templates.emailChangeRequest.html).toBe(DEFAULT_MAILS.confirmNewAddress);
    expect(auth.email.templates.emailChangeNotice.html).toBe(DEFAULT_MAILS.addressChangeRequested);
    expect(auth.email.templates.emailChangedNotice.html).toBe(DEFAULT_MAILS.addressChanged);
  });

  it('has no setting for a mail service besides SMTP, because nothing would read it', () => {
    setupTestEnvironment();
    process.env.ASCIIDOCOLLAB_GIT_CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32).toString('base64');
    loadConfig(path.resolve(__dirname, '../../config'));

    expect(Object.keys(getConfig().auth.email).toSorted((a, b) => a.localeCompare(b))).toEqual([
      'enabled', 'from', 'smtpHost', 'smtpPassword', 'smtpPort', 'smtpUser', 'templates',
    ]);
  });

  it('leaves out the small print when there is nothing to say in it', () => {
    expect(mailHtml({ preview: 'p', title: 't', paragraphs: ['Hello'] })).not.toContain('border-top');
  });
});
