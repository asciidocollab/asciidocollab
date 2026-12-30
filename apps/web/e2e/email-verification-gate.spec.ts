/**
 * Tests for the email-verification gate and the page behind a confirmation link.
 *
 * An unverified account cannot sign in, and the answer does not tell it from a wrong password.
 * A confirmation link does nothing by itself: it takes the password of the account as well, and then signs
 * the person in, on whatever device they opened it.
 */
import { test, expect } from '@playwright/test';
import {
  ensureTestUser,
  loginAdminViaApi,
  adminSetOpenRegistration,
  adminDeleteUserByEmail,
  TEST_USER,
} from './helpers/test-user';
import { confirmEmail } from './helpers/confirm-email';
import { waitForEmail, extractVerificationToken } from './helpers/mailpit';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const TEST_PASSWORD = 'TestP@ssw0rd123!';

test.describe('Email verification gate', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test('an unverified account cannot sign in, with the answer of a wrong password', async ({ page }) => {
    const email = `unverf-gate-${Date.now()}@example.com`;

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      // Register a new user via open registration — they will be unverified.
      const regResp = await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Unverified Gate User', password: TEST_PASSWORD },
      });
      expect(regResp.status()).toBe(202);

      await page.context().clearCookies();
      const unverified = await page.request.post(`${API_URL}/auth/login`, { data: { email, password: TEST_PASSWORD } });
      const wrongPassword = await page.request.post(`${API_URL}/auth/login`, {
        data: { email: TEST_USER.email, password: `${TEST_USER.password}-wrong` },
      });
      expect(unverified.status()).toBe(401);
      expect(wrongPassword.status()).toBe(401);
      expect(await unverified.text()).toBe(await wrongPassword.text());

      // No session came of it, so a protected endpoint stays closed.
      expect(await page.context().cookies()).toEqual([]);
      const profileResp = await page.request.patch(`${API_URL}/auth/me/profile`, {
        data: { displayName: 'Should Not Work' },
      });
      expect(profileResp.status()).toBe(401);
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });

  test('verified user can access protected endpoints normally', async ({ page }) => {
    // Admin user is verified — ensure they can still access their profile
    await loginAdminViaApi(page);
    const resp = await page.request.patch(`${API_URL}/auth/me/profile`, {
      data: { displayName: 'Admin User' },
    });
    expect(resp.status()).toBe(200);
  });

  test('anybody can ask for a new link, and the answer is the same for every address', async ({ page }) => {
    const email = `resend-public-${Date.now()}@example.com`;

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Resend Public', password: TEST_PASSWORD },
      });

      await page.context().clearCookies();
      const answers: string[] = [];
      for (const address of [email, TEST_USER.email, `nobody-${Date.now()}@example.com`]) {
        const resp = await page.request.post(`${API_URL}/auth/resend-verification`, { data: { email: address } });
        expect(resp.status()).toBe(202);
        answers.push(await resp.text());
      }
      expect(new Set(answers).size).toBe(1);
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });
});

test.describe('Verify-email page with and without a session', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test('the link needs the password of the account, and then signs the person in without an earlier session', async ({ page }) => {
    const email = `crossdev-${Date.now()}@example.com`;

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      // Register — user is unverified
      await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Cross Device User', password: TEST_PASSWORD },
      });

      // Get verification token from Mailpit
      const emailMessage = await waitForEmail(email);
      const token = extractVerificationToken(emailMessage.HTML);

      // Simulate opening the link on a DIFFERENT device — no session cookie
      await page.context().clearCookies();

      await page.goto(`/verify-email?token=${token}`);
      await page.getByLabel('Password').fill('Wrong-P@ssw0rd123!');
      await page.getByRole('button', { name: 'Confirm and sign in' }).click();
      await expect(page.getByText('This is not the password of the account.')).toBeVisible();
      const tooEarly = await page.request.post(`${API_URL}/auth/login`, { data: { email, password: TEST_PASSWORD } });
      expect(tooEarly.status()).toBe(401);

      // The wrong password did not use the link up.
      await confirmEmail(page, token, TEST_PASSWORD);
      const me = await page.request.get(`${API_URL}/auth/me`);
      expect(await me.json()).toMatchObject({ email, emailVerified: true });

      // Now it is used up.
      await page.goto(`/verify-email?token=${token}`);
      await page.getByLabel('Password').fill(TEST_PASSWORD);
      await page.getByRole('button', { name: 'Confirm and sign in' }).click();
      await expect(page.getByRole('link', { name: 'Get a new confirmation link' })).toBeVisible();
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });

  test('in a browser where somebody else is signed in, the link signs in the person it was sent to', async ({ page }) => {
    const email = `samedev-${Date.now()}@example.com`;

    await loginAdminViaApi(page);
    await adminSetOpenRegistration(page, true);

    try {
      await page.request.post(`${API_URL}/auth/register`, {
        data: { email, displayName: 'Same Device User', password: TEST_PASSWORD },
      });
      const emailMessage = await waitForEmail(email);
      const token = extractVerificationToken(emailMessage.HTML);

      // Nobody can be signed in to the unverified account, but somebody else can be in the same browser.
      await confirmEmail(page, token, TEST_PASSWORD);

      const me = await page.request.get(`${API_URL}/auth/me`);
      expect(await me.json()).toMatchObject({ email, emailVerified: true });
    } finally {
      await loginAdminViaApi(page);
      await adminSetOpenRegistration(page, false);
      await adminDeleteUserByEmail(page, email);
    }
  });
});
