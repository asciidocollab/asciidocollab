import { test, expect, type Locator, type Page } from '@playwright/test';
import { ensureTestUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject, createViewerInProject } from './helpers/test-project';
import { createAdocFile, editorContent, openFile, openProject, waitCollabSynced } from './helpers/editor';

const FILE = 'notes.adoc';
/** Longer than the editor is high, in a listing, which is not checked. */
const LISTING = `----\n${'x = 1\n'.repeat(80)}----\n`;
const TEXT = `= Notes\n\nThis is a grammer test.\n\nWe will recieve a letter.\n\n${LISTING}`;

/** Loading the checker's engine takes a while on a busy machine. */
const CHECKED = { timeout: 45_000 };

/** The underlined issues in the editor. */
function issues(page: Page): Locator {
  return editorContent(page).locator('.cm-lintRange');
}

/** Opens the file. */
async function openNotes(page: Page, projectId: string): Promise<void> {
  await openProject(page, projectId);
  await openFile(page, FILE, 'This is a');
  await waitCollabSynced(page);
}

/** Opens the file and waits until exactly these words are underlined. */
async function openAndExpect(page: Page, projectId: string, words: string[]): Promise<void> {
  await openNotes(page, projectId);
  await expect(issues(page)).toHaveText(words, CHECKED);
}

/** Ignores an issue from the bubble over its words. */
async function ignore(page: Page, word: string): Promise<void> {
  await issues(page).filter({ hasText: word }).hover();
  await page.locator('.cm-tooltip-lint').getByRole('button', { name: 'Ignore' }).click();
}

/** Ignores an issue and waits until the server has it. */
async function ignoreAndSave(page: Page, word: string): Promise<void> {
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/ignored-issues') && response.request().method() === 'POST',
  );
  await ignore(page, word);
  const response = await saved;
  expect(response.status()).toBe(201);
}

test.describe('Ignored grammar issues', () => {
  test.describe.configure({ timeout: 90_000 });

  let projectId: string;

  test.beforeAll(async () => {
    await ensureTestUser();
  });

  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Ignored issues ${Date.now()}`);
    await createAdocFile(page, projectId, FILE, TEXT);
  });

  test.afterEach(async ({ page }) => {
    if (projectId) await cleanupProject(page, projectId);
  });

  test('stay ignored after a reload, for this member alone', async ({ page, browser }) => {
    const member = await createViewerInProject(page, projectId);
    await openAndExpect(page, projectId, ['grammer', 'recieve']);
    await ignoreAndSave(page, 'grammer');
    await expect(issues(page)).toHaveText(['recieve']);
    await openAndExpect(page, projectId, ['recieve']);

    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      await signIn(other, member.email, member.password);
      await openAndExpect(other, projectId, ['grammer', 'recieve']);
    } finally {
      await context.close();
    }
  });

  test('are kept from both of two open tabs', async ({ page, context }) => {
    const second = await context.newPage();
    await openAndExpect(page, projectId, ['grammer', 'recieve']);
    await openAndExpect(second, projectId, ['grammer', 'recieve']);
    await ignoreAndSave(page, 'grammer');
    await ignoreAndSave(second, 'recieve');

    // One issue is written after the reload, so an empty page cannot pass for a checked one.
    await openNotes(page, projectId);
    await editorContent(page).getByText('We will').click();
    await page.keyboard.press('End');
    await page.keyboard.type(' It is definately so. ');
    await expect(issues(page)).toHaveText(['definately'], CHECKED);
  });

  test('say that they were not saved also after a file of another kind was opened', async ({ page }) => {
    await createAdocFile(page, projectId, 'other.json', '{"all": "is well"}\n');
    const answer = Promise.withResolvers<void>();
    await page.route('**/ignored-issues', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback();
      await answer.promise;
      await route.fulfill({ status: 500, body: '{}' });
    });
    await openAndExpect(page, projectId, ['grammer', 'recieve']);
    await ignore(page, 'grammer');
    await expect(issues(page)).toHaveText(['recieve']);
    await openFile(page, 'other.json', 'is well');
    answer.resolve();
    await expect(page.getByTestId('ignored-issues-banner')).toContainText('could not be ignored');
  });

  test('are shown again, with a message, when they cannot be saved', async ({ page }) => {
    await page.route('**/ignored-issues', (route) =>
      route.request().method() === 'POST' ? route.fulfill({ status: 500, body: '{}' }) : route.fallback(),
    );
    await openAndExpect(page, projectId, ['grammer', 'recieve']);
    await ignore(page, 'grammer');
    const message = page.getByTestId('ignored-issues-banner');
    await expect(message).toContainText('could not be ignored');
    await expect(issues(page)).toHaveText(['grammer', 'recieve']);
    // The editor makes room for the message.
    await expect(page.getByTestId('editor-status-bar')).toBeInViewport({ ratio: 1 });
    await message.getByRole('button', { name: 'Dismiss' }).click();
    await expect(message).toHaveCount(0);
  });
});
