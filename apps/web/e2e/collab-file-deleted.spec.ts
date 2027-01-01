import { test, expect } from '@playwright/test';
import { ensureTestUser, createInvitedUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject, createTestFile, addMemberByAddress } from './helpers/test-project';

// Deleting a file reaches the people who have it open: the API tells the collaboration server, which ends
// their sessions with a reason the page shows. Requires apps/api AND apps/collab.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const FILE = 'open.adoc';
const OTHER_FILE = 'other.adoc';
const TYPED = 'Typed before the deletion.';

test.describe('A file deleted while somebody else has it open', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  let projectId: string;
  let fileId: string;
  let colleague: { email: string; password: string };

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Collab File Deleted ${Date.now()}`);
    fileId = await createTestFile(page, projectId, null, FILE);
    await createTestFile(page, projectId, null, OTHER_FILE);
    colleague = { email: `deleted-file-${Date.now()}@example.com`, password: 'EditorP@ssw0rd123!' };
    await createInvitedUser(page, colleague.email, colleague.password, 'Colleague');
    await addMemberByAddress(page, projectId, colleague.email, 'editor');
  });

  test.afterEach(async ({ page }) => {
    await cleanupProject(page, projectId);
  });

  test('tells them, takes no more typing, lets them copy their text and open another file', async ({ page, browser }) => {
    const context = await browser.newContext();
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const theirs = await context.newPage();
    try {
      await signIn(theirs, colleague.email, colleague.password);
      await theirs.goto(`/dashboard/projects/${projectId}`);
      await theirs.getByTestId(`tree-node-${FILE}`).click();
      const synced = theirs.locator('.asciidoc-editor[data-collab-state="synced"]');
      const content = theirs.locator('.cm-editor .cm-content');
      await expect(synced).toBeVisible({ timeout: 15_000 });
      await content.click();
      await theirs.keyboard.type(TYPED);
      await expect(content).toContainText(TYPED);

      const deleted = await page.request.delete(`${API_URL}/projects/${projectId}/files/${fileId}`);
      expect(deleted.ok()).toBe(true);

      const strip = theirs.getByTestId('collab-banner-refused');
      await expect(strip).toHaveCount(1, { timeout: 10_000 });
      await expect(strip).toContainText('This file was deleted.');
      await expect(content).toHaveAttribute('contenteditable', 'false');
      await expect(content).toContainText(TYPED);

      await strip.getByRole('button', { name: 'Copy text' }).click();
      await expect(strip.getByRole('button', { name: 'Copied' })).toBeVisible();
      expect(await theirs.evaluate(() => navigator.clipboard.readText())).toContain(TYPED);

      // Only the file is gone: the project goes on.
      await theirs.getByTestId(`tree-node-${OTHER_FILE}`).click();
      await expect(synced).toBeVisible({ timeout: 15_000 });
      await expect(content).toHaveAttribute('contenteditable', 'true');
      await expect(strip).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});
