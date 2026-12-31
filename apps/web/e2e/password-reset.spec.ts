/** Resetting a forgotten password with the link in the mail. */
import { test, expect } from '@playwright/test';
import { ensureTestUser, loginAdminViaApi, createInvitedUser, forgetSession, adminDeleteUserByEmail } from './helpers/test-user';
import { signIn } from './helpers/test-project';
import { clearMailpitFor, waitForEmail } from './helpers/mailpit';

const OLD_PASSWORD = 'TestP@ssw0rd123!';
const NEW_PASSWORD = 'An0ther-P@ssw0rd!';

test.describe('Resetting a forgotten password', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test('the button in the mail leads to the page where the new password is chosen', async ({ page }) => {
    const email = `forgot-${Date.now()}@example.com`;

    await loginAdminViaApi(page);
    try {
      await createInvitedUser(page, email, OLD_PASSWORD);
      await clearMailpitFor(email);
      await page.context().clearCookies();

      await page.goto('/forgot-password');
      await page.getByLabel('Email').fill(email);
      await page.getByRole('form', { name: 'Forgot password' }).getByRole('button').click();
      const mail = await waitForEmail(email);

      // The whole address is followed as it stands in the mail, so a link to a page that does not exist fails here.
      const mailPage = await page.context().newPage();
      await mailPage.setContent(mail.HTML);
      const address = await mailPage.getByRole('link', { name: 'Choose a new password' }).getAttribute('href');
      await mailPage.close();
      await page.goto(address ?? '');

      const form = page.getByRole('form', { name: 'Reset password' });
      await form.getByLabel('New password', { exact: true }).fill(NEW_PASSWORD);
      await form.getByLabel('Confirm new password').fill(NEW_PASSWORD);
      await form.getByRole('button').click();
      await page.waitForURL(/\/login/);

      await signIn(page, email, NEW_PASSWORD);
      await expect(page).toHaveURL(/\/dashboard/);
    } finally {
      await forgetSession(page);
      await loginAdminViaApi(page);
      await adminDeleteUserByEmail(page, email);
    }
  });
});
