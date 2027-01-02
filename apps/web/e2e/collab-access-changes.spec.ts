import { test, expect, type Browser, type BrowserContext, type Locator, type Page, type WebSocket } from '@playwright/test';
import { ensureTestUser, createInvitedUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject, createTestFile, addMemberByAddress } from './helpers/test-project';

// What somebody may do changes while they have a document open: the API tells the collaboration server, which has
// it asked again, and their page follows without a reload. Requires apps/api AND apps/collab.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const FILE = 'shared.adoc';
const SYNCED = '.asciidoc-editor[data-collab-state="synced"]';

/** One person with the file open. */
interface Seat {
  context: BrowserContext;
  page: Page;
  text: Locator;
  /** Every connection of the page to the collaboration server. */
  sockets: WebSocket[];
}

test.describe('Access that changes while a document is open', () => {
  test.beforeAll(async () => {
    await ensureTestUser();
  });

  let projectId: string;
  let colleague: { email: string; password: string; userId: string };
  let seats: Seat[];

  test.beforeEach(async ({ page }) => {
    seats = [];
    await signIn(page);
    projectId = await createProject(page, `Access Changes ${Date.now()}`);
    await createTestFile(page, projectId, null, FILE);
    const email = `access-changes-${Date.now()}@example.com`;
    const password = 'EditorP@ssw0rd123!';
    await createInvitedUser(page, email, password, 'Colleague');
    await addMemberByAddress(page, projectId, email, 'editor');
    const listed = await page.request.get(`${API_URL}/api/projects/${projectId}/members`);
    const { data }: { data: { members: { email: string; userId: string }[] } } = await listed.json();
    colleague = { email, password, userId: data.members.find((member) => member.email === email)?.userId ?? '' };
  });

  test.afterEach(async ({ page }) => {
    for (const { context } of seats) await context.close();
    await cleanupProject(page, projectId);
  });

  async function openFile(page: Page): Promise<Locator> {
    await page.goto(`/dashboard/projects/${projectId}`);
    await page.getByTestId(`tree-node-${FILE}`).click();
    await expect(page.locator(SYNCED)).toBeVisible({ timeout: 15_000 });
    return page.locator('.cm-editor .cm-content');
  }

  async function sitDown(browser: Browser): Promise<Seat> {
    const context = await browser.newContext();
    const page = await context.newPage();
    const sockets: WebSocket[] = [];
    page.on('websocket', (socket) => { if (!socket.url().includes('_next')) sockets.push(socket); });
    await signIn(page, colleague.email, colleague.password);
    const seat = { context, page, sockets, text: await openFile(page) };
    seats.push(seat);
    return seat;
  }

  async function typeLine({ page, text }: Pick<Seat, 'page' | 'text'>, line: string): Promise<void> {
    await text.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type(`${line}\n`);
  }

  const memberUrl = () => `${API_URL}/api/projects/${projectId}/members/${colleague.userId}`;

  async function giveRole(page: Page, role: 'viewer' | 'editor'): Promise<void> {
    const changed = await page.request.patch(memberUrl(), { data: { role } });
    expect(changed.ok()).toBe(true);
  }

  test('a role that changes reaches the open document, and being removed ends it', async ({ page, browser }) => {
    const ours = { page, text: await openFile(page) };
    const theirs = await sitDown(browser);
    await typeLine(theirs, 'Written as an editor.');
    await expect(ours.text).toContainText('Written as an editor.');

    await theirs.page.keyboard.type('The last words before it changes.');
    await giveRole(page, 'viewer');
    await expect(theirs.page.getByTestId('collab-banner-readonly')).toBeVisible({ timeout: 10_000 });
    await expect(theirs.text).toHaveAttribute('contenteditable', 'false');
    // Nothing they typed is lost to the others, and the others notice nothing.
    await expect(ours.text).toContainText('The last words before it changes.');
    await typeLine(ours, 'We write on.');
    await expect(theirs.text).toContainText('We write on.');

    await giveRole(page, 'editor');
    await expect(theirs.text).toHaveAttribute('contenteditable', 'true', { timeout: 10_000 });
    await expect(theirs.page.locator(SYNCED)).toBeVisible();
    await typeLine(theirs, 'Written as an editor again.');
    await expect(ours.text).toContainText('Written as an editor again.');

    const removed = await page.request.delete(memberUrl());
    expect(removed.ok()).toBe(true);
    const strip = theirs.page.getByTestId('collab-banner-refused');
    await expect(strip).toContainText('You no longer have access to this project.', { timeout: 10_000 });
    await expect(theirs.text).toHaveAttribute('contenteditable', 'false');
    await typeLine(ours, 'Written without them.');
    await expect(theirs.text).not.toContainText('Written without them.');

    // The page has left both rooms and asks for neither again.
    await expect.poll(() => theirs.sockets.filter((socket) => !socket.isClosed())).toEqual([]);

    await strip.getByRole('link', { name: 'Back to projects' }).click();
    await expect(theirs.page).toHaveURL(/\/dashboard$/);
  });

  test('signing out in another tab makes the document read-only until they sign in again', async ({ page, browser }) => {
    const theirs = await sitDown(browser);
    await typeLine(theirs, 'Written before signing out.');

    const signedOut = await theirs.context.request.post(`${API_URL}/auth/logout`);
    expect(signedOut.ok()).toBe(true);
    const strip = theirs.page.getByTestId('collab-banner-refused');
    await expect(strip).toContainText('You are signed out.', { timeout: 10_000 });
    await expect(theirs.text).toHaveAttribute('contenteditable', 'false');

    await signIn(await theirs.context.newPage(), colleague.email, colleague.password);
    await expect(theirs.text).toHaveAttribute('contenteditable', 'true', { timeout: 30_000 });
    await typeLine(theirs, 'Written after signing in again.');
    await expect(await openFile(page)).toContainText('Written after signing in again.');
  });

  test('a page waits for its own person while somebody else is signed in to the browser', async ({ page, browser }) => {
    const theirs = await sitDown(browser);
    await typeLine(theirs, 'Written by the colleague.');
    const visitor = { email: `access-visitor-${Date.now()}@example.com`, password: 'VisitorP@ssw0rd123!' };
    await createInvitedUser(page, visitor.email, visitor.password, 'Visitor');
    const signInAs = async ({ email, password }: typeof visitor) => {
      const signedIn = await theirs.context.request.post(`${API_URL}/auth/login`, { data: { email, password } });
      expect(signedIn.ok()).toBe(true);
    };

    await signInAs(visitor);
    const strip = theirs.page.getByTestId('collab-banner-refused');
    await expect(strip).toContainText('Somebody else is signed in', { timeout: 10_000 });
    await expect(theirs.text).toHaveAttribute('contenteditable', 'false');

    // A member changes meanwhile: the page is not led away from its text.
    await giveRole(page, 'viewer');
    await giveRole(page, 'editor');
    await expect(strip).toContainText('Somebody else is signed in');

    await signInAs(colleague);
    await expect(theirs.text).toHaveAttribute('contenteditable', 'true', { timeout: 30_000 });
    await typeLine(theirs, 'Written after coming back.');
    await expect(await openFile(page)).toContainText('Written after coming back.');
  });
});
