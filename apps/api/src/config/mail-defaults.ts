import { mailHtml } from './mail-html';

const CONFIRM_ADDRESS = mailHtml({
  preview: 'One more step before you can use your account.',
  title: 'Confirm your email address',
  paragraphs: [
    'Welcome to AsciiDoCollab! Confirm that this address is yours, and your account is ready.',
    'The page asks for the password you chose when you registered.',
  ],
  action: { label: 'Confirm email address', url: '{frontendUrl}/verify-email?token={token}' },
  notes: ['You did not register? Then you can ignore this email.'],
});

/** The HTML of our mails, unless the configuration replaces it. */
export const DEFAULT_MAILS = {
  invitation: mailHtml({
    preview: '{invitedBy} invited you to write together.',
    title: 'You are invited to AsciiDoCollab',
    paragraphs: [
      '<strong>{invitedBy}</strong> invited you to AsciiDoCollab, where people write AsciiDoc documents together.',
      'Accept the invitation to choose your name and password.',
    ],
    action: { label: 'Accept invitation', url: '{frontendUrl}/accept-invite?token={token}' },
    notes: ['You do not know this person? Then you can ignore this email.'],
  }),
  confirmAddress: CONFIRM_ADDRESS,
  resetPassword: mailHtml({
    preview: 'Choose a new password for your account.',
    title: 'Reset your password',
    paragraphs: ['Somebody asked to reset the password of your account. Was it you? Then choose a new one.'],
    action: { label: 'Choose a new password', url: '{frontendUrl}/reset-password?token={token}' },
    notes: ['You did not ask for this? Then you can ignore this email. Your password stays the same.'],
  }),
  passwordChanged: mailHtml({
    preview: 'If it was not you, reset your password now.',
    title: 'Your password was changed',
    paragraphs: [
      'The password of your account was changed. Was it you? Then there is nothing to do here.',
      'It was not you? Reset your password now. This signs everybody out of your account.',
    ],
    action: { label: 'Reset password', url: '{frontendUrl}/forgot-password' },
  }),
  confirmNewAddress: mailHtml({
    preview: 'One more step before your new address is in use.',
    title: 'Confirm your new email address',
    paragraphs: [
      'You asked to use this address for your AsciiDoCollab account. It takes effect once you confirm it.',
      'The page asks for the password of your account.',
    ],
    action: { label: 'Confirm new address', url: '{frontendUrl}/email-confirm?token={token}' },
    notes: ['You did not ask for this? Then you can ignore this email.'],
  }),
  addressChangeRequested: mailHtml({
    preview: 'If it was not you, reset your password now.',
    title: 'Somebody asked to change your email address',
    paragraphs: [
      'Somebody who is signed in to your account and knows its password asked to change its email address. The change takes effect once it is confirmed from the new address.',
      'Was it you? Then there is nothing to do here.',
      'It was not you? Reset your password now. This cancels the change and signs everybody out of your account.',
    ],
    action: { label: 'Reset password', url: '{frontendUrl}/forgot-password' },
  }),
  addressChanged: mailHtml({
    preview: 'If it was not you, contact your administrator now.',
    title: 'Your email address was changed',
    paragraphs: [
      'Your account now has another email address. This one no longer works for signing in or for resetting the password.',
      'Was it you? Then there is nothing to do here.',
      'It was not you? Contact the administrator of {frontendUrl} now. A password reset cannot help you any more.',
    ],
  }),
} as const;
