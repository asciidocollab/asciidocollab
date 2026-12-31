/**
 * Changing the email address of an account: it takes the password twice, once with the request and once on the page
 * behind the link sent to the new address, and the old address is told of both.
 */
import { test, expect } from '@playwright/test';
import { ensureTestUser, loginAdminViaApi, createInvitedUser, forgetSession, adminDeleteUserByEmail } from './helpers/test-user';
import { signIn } from './helpers/test-project';
import { clearMailpitFor, waitForEmail, extractEmailChangeToken } from './helpers/mailpit';

const PASSWORD = 'TestP@ssw0rd123!';

test.describe('Changing the email address', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test('takes the password, tells the old address, and moves signing in to the new one', async ({ page }) => {
    const stamp = Date.now();
    const oldEmail = `change-old-${stamp}@example.com`;
    const newEmail = `change-new-${stamp}@example.com`;

    await loginAdminViaApi(page);
    try {
      await createInvitedUser(page, oldEmail, PASSWORD);
      await clearMailpitFor(oldEmail);
      await page.context().clearCookies();
      await signIn(page, oldEmail, PASSWORD);

      await page.goto('/dashboard/account?section=email');
      const form = page.getByRole('form', { name: 'Change email' });
      await form.getByLabel('New email address').fill(newEmail);
      await form.getByLabel('Current password').fill(`${PASSWORD}-wrong`);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(form.getByRole('alert')).toHaveText('Current password is incorrect');

      await form.getByLabel('Current password').fill(PASSWORD);
      await form.getByRole('button', { name: 'Save' }).click();
      await expect(page.getByText(`Check your email at ${newEmail}`)).toBeVisible();

      const requested = await waitForEmail(oldEmail);
      expect(requested.HTML).toContain('/forgot-password');
      expect(requested.HTML).not.toContain(newEmail);
      await clearMailpitFor(oldEmail);

      const confirmation = await waitForEmail(newEmail);
      await page.goto(`/email-confirm?token=${extractEmailChangeToken(confirmation.HTML)}`);
      await page.getByLabel('Password').fill(PASSWORD);
      await page.getByRole('button', { name: 'Confirm new email' }).click();
      await page.waitForURL(/\/dashboard\/account\?confirmed=email/);

      const changed = await waitForEmail(oldEmail);
      expect(changed.HTML).toContain('administrator');

      await forgetSession(page);
      await signIn(page, newEmail, PASSWORD);
      await page.goto('/dashboard/account?section=email');
      await expect(page.getByText(newEmail)).toBeVisible();
    } finally {
      await forgetSession(page);
      await loginAdminViaApi(page);
      await adminDeleteUserByEmail(page, oldEmail);
      await adminDeleteUserByEmail(page, newEmail);
    }
  });
});
