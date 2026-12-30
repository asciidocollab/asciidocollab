import type { Page } from '@playwright/test';

/**
 * Opens a confirmation link and enters the password of the account, which signs the person in.
 *
 * @param page - The browser page.
 * @param token - The token from the mail.
 * @param password - The password chosen at registration.
 */
export async function confirmEmail(page: Page, token: string, password: string): Promise<void> {
  await page.goto(`/verify-email?token=${token}`);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Confirm and sign in' }).click();
  await page.waitForURL(/\/dashboard/);
}
