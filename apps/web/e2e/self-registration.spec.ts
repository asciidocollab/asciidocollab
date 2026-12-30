import { test, expect } from '@playwright/test';
import {
  ensureTestUser,
  loginAdminViaApi,
  logoutViaApi,
  adminSetOpenRegistration,
  adminDeleteUserByEmail,
} from './helpers/test-user';
import { confirmEmail } from './helpers/confirm-email';
import { clearMailpitFor, waitForEmail, extractVerificationToken } from './helpers/mailpit';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

test.describe('Self-registration with email verification', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test('open registration flow: register → check email → verify → dashboard', async ({ page }) => {
    const email = `selfreg-${Date.now()}@example.com`;
    const password = 'RegP@ssw0rd123!';

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      // Register via API
      const regResp = await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Self Reg User', password },
      });
      expect(regResp.status()).toBe(202);

      // The account cannot be used before its address is verified.
      await logoutViaApi(page);
      const tooEarly = await page.request.post(`${API_URL}/auth/login`, { data: { email, password } });
      expect(tooEarly.status()).toBe(401);

      // Fetch verification token from Mailpit
      const emailMessage = await waitForEmail(email);
      const token = extractVerificationToken(emailMessage.HTML);

      await confirmEmail(page, token, password);
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });

  test('signing in to an unverified account looks like a wrong password', async ({ page }) => {
    const email = `unverified-${Date.now()}@example.com`;
    const password = 'RegP@ssw0rd123!';

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      const registered = await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Unverified User', password },
      });
      expect(registered.status()).toBe(202);
      await logoutViaApi(page);

      await page.goto('/login');
      const newLink = page.getByRole('link', { name: /get a new confirmation link/i });
      for (const attempt of [password, 'Wrong-P@ssw0rd123!']) {
        // The page offers a new link before anybody tried to sign in, so it says nothing about the attempt.
        await expect(newLink).toBeVisible();
        await page.getByLabel(/email/i).fill(email);
        await page.getByLabel(/password/i).fill(attempt);
        await page.getByRole('button', { name: /sign in/i }).click();
        await expect(page.getByText('Invalid email or password')).toBeVisible();
        await page.reload();
      }

      // Nobody is signed in.
      await page.goto('/dashboard');
      await expect(page).toHaveURL(/\/login/);
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });

  test('a person who is signed out gets a new verification link that works', async ({ page }) => {
    const email = `resend-${Date.now()}@example.com`;
    const password = 'RegP@ssw0rd123!';

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Resend User', password },
      });
      await waitForEmail(email);
      await logoutViaApi(page);

      await page.goto('/login');
      await page.getByRole('link', { name: /get a new confirmation link/i }).click();
      await page.waitForURL(/\/verify-email-required/);

      // Drop only THIS address's earlier registration email, so the `waitForEmail` below can only match
      // the resent one. Emptying the whole mailbox would delete mail other concurrently-running specs
      // are waiting for (Mailpit is shared across projects).
      await clearMailpitFor(email);
      await page.getByLabel(/email/i).fill(email);
      await page.getByRole('button', { name: /send a new link/i }).click();
      await expect(page.getByText(/a new link is on its way/i)).toBeVisible({ timeout: 5000 });

      const resendEmail = await waitForEmail(email);
      await confirmEmail(page, extractVerificationToken(resendEmail.HTML), password);
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });

  test('registration returns 202 for existing email (anti-enumeration)', async ({ page }) => {
    // The admin user already exists — registering with the same email must return 202, not 4xx.
    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      const resp = await page.request.post(`${API_URL}/auth/register`, {
        data: { email: 'admin@example.com', displayName: 'Dup', password: 'RegP@ssw0rd123!' },
      });
      expect(resp.status()).toBe(202);
    } finally {
      await adminSetOpenRegistration(page, false);
    }
  });

  test('register page not accessible when open registration is disabled', async ({ page }) => {
    // Explicitly set state — do not rely on prior test cleanup.
    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, false);
    await page.context().clearCookies();

    await page.goto('/register');
    // Must redirect to /login — /register itself is not acceptable because that
    // would mean registration is open, which is the opposite of what we're testing.
    await expect(page).toHaveURL(/\/login/);
    await expect(page.getByRole('button', { name: /sign in/i })).toBeVisible();
  });
});
