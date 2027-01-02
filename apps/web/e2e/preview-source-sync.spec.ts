import { test, expect, type Locator, type Page } from '@playwright/test';
import { ensureTestUser } from './helpers/test-user';
import { signIn, createProject, cleanupProject, createTestFolder } from './helpers/test-project';
import { createAdocFile, editorContent, expandPreview, openFile, openProject, setMainFile, waitCollabSynced } from './helpers/editor';
import { resetEditorPreferences, setEditorPreferences } from './helpers/editor-preferences';
import { distanceFromTop, previewContent, selectPreviewStyle } from './helpers/preview';

/**
 * The editor and the HTML preview show the same place: the preview follows the editor, and a click in the
 * preview leads to the line that the block was written on.
 *
 * Every check names the block or the line. "Something scrolled" would also pass when the preview shows
 * another place than the editor.
 */

/** Paragraphs that can be told apart, each long enough to wrap. */
const paragraphs = (name: string, count: number): string[] =>
  Array.from({ length: count }, (_, index) => [
    `${name} paragraph ${index + 1}. The pump is checked before each start, and the values are written down.`,
    '',
  ]).flat();

const CHAPTER = ['= Chapter one', '', ...paragraphs('Chapter', 12)];
const BOOK = [
  '= Pump station manual',
  'Ana Costa',
  ':stem: latexmath',
  '',
  'Introduction. See <<checks>> and https://example.com/docs[the docs].',
  '',
  '== Overview',
  '',
  ...paragraphs('Overview', 12),
  '[mermaid]',
  '....',
  'graph TD; A-->B; B-->C',
  '....',
  '',
  'image::plan.svg[Plan of the station]',
  '',
  'include::chapters/one.adoc[leveloffset=+1]',
  '',
  '== Operation',
  '',
  ...paragraphs('Operation', 14),
  '[stem]',
  '++++',
  String.raw`\frac{a}{b} = \sum_{i=1}^{n} x_i`,
  '++++',
  '',
  '[#checks]',
  '== Daily checks',
  '',
  ...paragraphs('Checks', 14),
  '[cols=2]',
  '|===',
  '|Table cell A |Table cell B',
  '|===',
  '',
  '----',
  'listing line',
  '----',
  '',
  ...paragraphs('Closing', 20),
];

/** The 1-based line that starts with a text. */
const lineOf = (source: readonly string[], start: string): number => source.findIndex((line) => line.startsWith(start)) + 1;

/** How far from the top edge a block may stand that the preview was asked to show there. */
const AT_THE_TOP = 40;

/** Waits until the cursor is in a line, as the status bar of the editor tells. */
async function expectCursorIn(page: Page, line: number, timeout = 5000): Promise<void> {
  await expect(page.getByText(/^Ln \d+, Col \d+$/)).toHaveText(new RegExp(`^Ln ${line}, `), { timeout });
}

/** The block of the rendered document that starts with a text. */
const block = (page: Page, start: string): Locator =>
  previewContent(page).locator('p, h1, h2, h3, pre, a').filter({ hasText: new RegExp(`^${start}`) }).first();

/** The line of the book at the top edge of what is visible of the editor, or the next one when it is blank. */
async function topEditorLine(page: Page): Promise<number> {
  const text = await page.locator('.cm-scroller').evaluate((scroller) => {
    const edge = scroller.getBoundingClientRect().top;
    const lines = [...scroller.querySelectorAll('.cm-line')].filter((line) => line.textContent.trim() !== '');
    return lines.find((line) => line.getBoundingClientRect().bottom > edge + 1)?.textContent ?? '';
  });
  return BOOK.indexOf(text) + 1;
}

/** The last line of the book with text that starts at or above the top edge of the editor: the preview shows its block. */
async function lineReachingEditorTop(page: Page): Promise<number> {
  const text = await page.locator('.cm-scroller').evaluate((scroller) => {
    const edge = scroller.getBoundingClientRect().top;
    const lines = [...scroller.querySelectorAll('.cm-line')].filter((line) => line.textContent.trim() !== '');
    return lines.findLast((line) => line.getBoundingClientRect().top <= edge + 1)?.textContent ?? '';
  });
  return BOOK.indexOf(text) + 1;
}

/** The line of the book that the block at the top edge of the preview was written on. */
async function lineAtPreviewTop(page: Page): Promise<number> {
  return previewContent(page).evaluate((content, slack) => {
    const blocks = [...content.querySelectorAll<HTMLElement>('[data-source-file="main.adoc"][data-source-line]')];
    const first = blocks.find((element) => element.getBoundingClientRect().top > -3);
    return first !== undefined && first.getBoundingClientRect().top < slack ? Number(first.dataset.sourceLine) : Number.NaN;
  }, AT_THE_TOP);
}

/** Waits until the preview shows a block at its top edge, and stays there. */
async function expectAtTop(page: Page, target: Locator): Promise<void> {
  const distance = (): Promise<number> => distanceFromTop(target);
  await expect.poll(async () => Math.abs(await distance()), { timeout: 15_000 }).toBeLessThan(AT_THE_TOP);
  await page.waitForTimeout(400);
  expect(Math.abs(await distance())).toBeLessThan(AT_THE_TOP);
}

/** Scrolls the editor with the wheel until a line can be clicked, and clicks it. */
async function clickInEditor(page: Page, start: string): Promise<void> {
  const line = editorContent(page).locator('.cm-line').filter({ hasText: new RegExp(`^${start}`) }).first();
  const scroller = page.locator('.cm-scroller');
  await scroller.hover({ position: { x: 200, y: 200 } });
  const wanted = lineOf(BOOK, start);
  await expect(async () => {
    const [view, box] = [await scroller.boundingBox(), (await line.isVisible()) ? await line.boundingBox() : null];
    if (view === null) throw new Error('the editor is not on screen');
    // The editor draws only the lines around what it shows.
    const isAbove = box === null ? (await topEditorLine(page)) > wanted : box.y < view.y;
    const isBelow = box === null ? !isAbove : box.y + box.height > view.y + view.height;
    if (isAbove) await page.mouse.wheel(0, -200);
    if (isBelow) await page.mouse.wheel(0, 200);
    expect(isAbove || isBelow).toBe(false);
  }).toPass({ timeout: 20_000, intervals: [60] });
  await line.click({ position: { x: 30, y: 6 } });
  await expectCursorIn(page, wanted);
}

/** Clicks a block of the preview near its start, where the text is. */
async function clickInPreview(target: Locator): Promise<void> {
  await target.scrollIntoViewIfNeeded();
  await target.click({ position: { x: 12, y: 8 } });
}

/** Lets no answer to some requests through before they are released. */
async function holdBack(page: Page, url: string): Promise<{ readonly release: () => void }> {
  let release: (() => void) | undefined;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.route(url, async (route) => {
    await held;
    await route.continue();
  });
  return { release: () => release?.() };
}

/** Opens the book with its includes shown, and waits for its diagram and its formula. Returns its id. */
async function openBook(page: Page, projectId: string): Promise<string> {
  const chapters = await createTestFolder(page, projectId, null, 'chapters');
  await createAdocFile(page, projectId, 'one.adoc', CHAPTER.join('\n'), chapters);
  const book = await createAdocFile(page, projectId, 'main.adoc', BOOK.join('\n'));
  await openProject(page, projectId);
  await openFile(page, 'main.adoc', 'Pump station manual');
  await waitCollabSynced(page);
  await expandPreview(page);
  await page.getByTestId('show-includes-toggle').click();
  await expect(previewContent(page)).toContainText('Chapter paragraph 12.', { timeout: 20_000 });
  await expect(previewContent(page).locator('.adc-diagram-output svg')).toBeVisible({ timeout: 30_000 });
  await expect(previewContent(page).locator('math')).toBeVisible({ timeout: 30_000 });
  return book;
}

test.describe('the editor and the preview show the same place', () => {
  // The collaborative sync, a book of two files, a diagram engine, and animated scrolling.
  test.describe.configure({ timeout: 120_000 });

  let projectId: string;

  test.beforeEach(async ({ page }) => {
    await ensureTestUser();
    await signIn(page);
    await setEditorPreferences(page, { scrollSyncEnabled: true, previewStyle: 'asciidocollab', softWrap: true });
    projectId = await createProject(page, `Same Place ${Date.now()}`);
    await page.route('**/images/plan.svg*', async (route) => {
      await route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#9fc9c4"/></svg>',
      });
    });
  });

  test.afterEach(async ({ page }) => {
    await cleanupProject(page, projectId);
    await resetEditorPreferences(page);
  });

  for (const style of ['asciidocollab', 'asciidoctor', 'print'] as const) {
    test(`the preview follows the cursor and the wheel, ${style}`, async ({ page }) => {
      await openBook(page, projectId);
      await selectPreviewStyle(page, style);

      for (const start of ['Operation paragraph 9', 'Overview paragraph 6', 'Checks paragraph 4']) {
        await clickInEditor(page, start);
        await expectAtTop(page, block(page, start));
      }

      // A long line takes more than one press to leave.
      await expect(async () => {
        await page.keyboard.press('ArrowDown');
        await expectCursorIn(page, lineOf(BOOK, 'Checks paragraph 5'), 200);
      }).toPass({ timeout: 10_000, intervals: [60] });
      await expectAtTop(page, block(page, 'Checks paragraph 5'));

      await page.locator('.cm-scroller').hover({ position: { x: 200, y: 200 } });
      for (let turn = 0; turn < 5; turn += 1) await page.mouse.wheel(0, -350);
      // The block at the top is the one that the top line of the editor is in.
      await expect(async () => {
        const [editor, preview] = [await topEditorLine(page), await lineAtPreviewTop(page)];
        expect(Math.abs(editor - preview), `editor at line ${editor}, preview at line ${preview}`).toBeLessThanOrEqual(1);
      }).toPass({ timeout: 15_000 });
    });

    test(`a click in the preview leads to the line, ${style}`, async ({ page }) => {
      await openBook(page, projectId);
      await selectPreviewStyle(page, style);

      for (const start of ['Operation paragraph 5', 'Closing paragraph 7', 'Overview paragraph 2']) {
        await clickInPreview(block(page, start));
        await expectCursorIn(page, lineOf(BOOK, start));
      }
      await clickInPreview(previewContent(page).locator('.listingblock pre'));
      await expectCursorIn(page, lineOf(BOOK, '----'));
      await clickInPreview(previewContent(page).locator('td').filter({ hasText: 'Table cell B' }));
      await expectCursorIn(page, lineOf(BOOK, '[cols=2]'));

      // Text of another file opens that file.
      await clickInPreview(block(page, 'Chapter paragraph 9'));
      await expect(editorContent(page)).toContainText('Chapter paragraph 9', { timeout: 20_000 });
      await expectCursorIn(page, lineOf(CHAPTER, 'Chapter paragraph 9'), 20_000);
      await expect(page.locator('.cm-editor')).not.toContainText('Operation paragraph');
    });
  }

  test('the preview goes to what the editor shows when it starts to follow, not to the cursor', async ({ page }) => {
    await setEditorPreferences(page, { scrollSyncEnabled: false, previewStyle: 'asciidocollab', softWrap: true });
    await openBook(page, projectId);
    await page.locator('.cm-scroller').hover({ position: { x: 200, y: 200 } });
    await expect(async () => {
      if ((await topEditorLine(page)) < lineOf(BOOK, 'Operation paragraph 4')) await page.mouse.wheel(0, 200);
      expect(await topEditorLine(page)).toBeGreaterThanOrEqual(lineOf(BOOK, 'Operation paragraph 4'));
    }).toPass({ timeout: 20_000, intervals: [60] });
    // The editor tells a line once it stands still. Nothing on the page shows that it has, so this looks until two
    // looks in a row find it at the same place.
    let lastSeen = -1;
    await expect(async () => {
      const [seen, before] = [await page.locator('.cm-scroller').evaluate((scroller) => scroller.scrollTop), lastSeen];
      lastSeen = seen;
      expect(seen).toBe(before);
    }).toPass({ timeout: 20_000, intervals: [200] });
    await expectCursorIn(page, 1);
    const shown = await lineReachingEditorTop(page);

    await page.getByRole('button', { name: 'enable scroll sync' }).click();
    await expect.poll(() => lineAtPreviewTop(page), { timeout: 15_000 }).toBe(shown);
    await expectCursorIn(page, 1);
  });

  test('each click leads to the line of its own file, also while that file is loading', async ({ page }) => {
    await openBook(page, projectId);
    await clickInPreview(block(page, 'Operation paragraph 5'));
    await expectCursorIn(page, lineOf(BOOK, 'Operation paragraph 5'));

    // The chapter does not come before both of its paragraphs were clicked.
    const sessions = await holdBack(page, '**/collab');
    await clickInPreview(block(page, 'Chapter paragraph 2'));
    await expect(page.locator('.cm-editor')).toHaveCount(0);
    await clickInPreview(block(page, 'Chapter paragraph 9'));
    sessions.release();
    await expect(editorContent(page)).toContainText('Chapter paragraph 9', { timeout: 20_000 });
    await expectCursorIn(page, lineOf(CHAPTER, 'Chapter paragraph 9'), 20_000);

    // Back in the book, the cursor is where it was left.
    await openFile(page, 'main.adoc', 'Operation paragraph 5');
    await expectCursorIn(page, lineOf(BOOK, 'Operation paragraph 5'), 20_000);
  });

  test('a click leads to the file of the page also when that was drawn before the list of files was there', async ({ page }) => {
    const book = await openBook(page, projectId);
    await setMainFile(page, projectId, book);
    await openFile(page, 'one.adoc', 'Chapter paragraph 2');
    const texts = await holdBack(page, '**/content');
    await page.reload();
    await expect(block(page, 'Chapter paragraph 2')).toBeVisible({ timeout: 20_000 });

    const sessions = await holdBack(page, '**/collab');
    await page.getByTestId('tree-node-main.adoc').click();
    await expect(page.locator('.cm-editor')).toHaveCount(0);
    texts.release();
    // Nothing can be exported before the list is there.
    await expect(page.getByRole('button', { name: 'Export to PDF' })).not.toHaveAttribute('aria-disabled', 'true');
    await clickInPreview(block(page, 'Chapter paragraph 2'));
    sessions.release();
    await expect(editorContent(page)).toContainText('Chapter paragraph 2', { timeout: 20_000 });
    await expectCursorIn(page, lineOf(CHAPTER, 'Chapter paragraph 2'), 20_000);
  });

  test('text can be selected in the preview without leaving the line', async ({ page }) => {
    await openBook(page, projectId);
    await clickInPreview(block(page, 'Operation paragraph 2'));
    const line = lineOf(BOOK, 'Operation paragraph 2');
    await expectCursorIn(page, line);
    // The preview scrolls to the block that was clicked.
    await expectAtTop(page, block(page, 'Operation paragraph 2'));

    const other = block(page, 'Operation paragraph 4');
    await other.scrollIntoViewIfNeeded();
    const box = await other.boundingBox();
    if (box === null) throw new Error('the paragraph is not on screen');
    await page.mouse.move(box.x + 4, box.y + 8);
    await page.mouse.down();
    await page.mouse.move(box.x + 180, box.y + 8, { steps: 6 });
    await page.mouse.up();
    expect(await other.evaluate((element) => element.ownerDocument.getSelection()?.toString().length)).toBeGreaterThan(5);
    await page.waitForTimeout(500);
    await expectCursorIn(page, line);
  });

  test('links in the preview: inside the document it scrolls, outside it opens a tab', async ({ page, context }) => {
    await openBook(page, projectId);
    const address = page.url();
    await previewContent(page).locator('p a[href="#checks"]').click();
    await expectAtTop(page, previewContent(page).locator('#checks'));

    await context.route('https://example.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Docs</p>' }));
    const tab = context.waitForEvent('page');
    await previewContent(page).locator('a[href="https://example.com/docs"]').click();
    const opened = await tab;
    await opened.waitForURL('https://example.com/docs');
    expect(await opened.evaluate(() => globalThis.opener === null)).toBe(true);
    expect(page.url()).toBe(address);
    await expect(previewContent(page)).toContainText('Operation paragraph 1.');
  });

  test('an entry of the outline is shown in the editor and in the preview', async ({ page }) => {
    await openBook(page, projectId);
    await page.getByRole('tab', { name: /outline/i }).click();
    await page.getByRole('button', { name: 'Daily checks', exact: true }).click();
    await expectCursorIn(page, lineOf(BOOK, '== Daily checks'));
    await expectAtTop(page, previewContent(page).locator('#checks'));
  });

  test('the preview stays where it is when following is off, and a click still leads it', async ({ page }) => {
    await openBook(page, projectId);
    await clickInEditor(page, 'Overview paragraph 6');
    await expectAtTop(page, block(page, 'Overview paragraph 6'));
    const toggle = page.getByTestId('scroll-sync-toggle');
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await page.locator('.cm-scroller').hover({ position: { x: 200, y: 200 } });
    for (let turn = 0; turn < 5; turn += 1) await page.mouse.wheel(0, 350);
    await expect.poll(() => topEditorLine(page)).toBeGreaterThan(lineOf(BOOK, 'Overview paragraph 6') + 10);
    await expectAtTop(page, block(page, 'Overview paragraph 6'));

    await clickInEditor(page, 'Checks paragraph 9');
    await page.keyboard.down('Control');
    await editorContent(page).locator('.cm-activeLine').first().click({ position: { x: 30, y: 6 } });
    await page.keyboard.up('Control');
    await expectAtTop(page, block(page, 'Checks paragraph 9'));
  });

  test('the preview shows the line again once a late picture has its size', async ({ page }) => {
    let release: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route('**/images/plan.svg*', async (route) => {
      await held;
      await route.fallback();
    });
    await openBook(page, projectId);
    await clickInEditor(page, 'Operation paragraph 9');
    await expectAtTop(page, block(page, 'Operation paragraph 9'));
    release?.();
    await expect.poll(() => previewContent(page).getByAltText('Plan of the station')
      .evaluate((image) => image.getBoundingClientRect().height)).toBeGreaterThan(100);
    await expectAtTop(page, block(page, 'Operation paragraph 9'));
  });
});
