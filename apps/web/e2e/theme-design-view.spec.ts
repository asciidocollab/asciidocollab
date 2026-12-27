import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { createAdocFile, editorContent, EDITOR_EDITABLE_TIMEOUT, getEditorText, liveReplaceLine, openFile, openProject, setMainFile, showThemeYaml, typeAtEnd } from './helpers/editor';
import { fontsOf, pixelsNear, requirePdfTools, wordOf } from './helpers/pdf-file';
import { addMemberToProject } from './helpers/review';
import { expectChosen, pickOption } from './helpers/select';
import { cleanupProject, createProject, createViewerInProject, signIn } from './helpers/test-project';
import { ensureTestUser } from './helpers/test-user';

// A theme is changed with controls alone. What they do is seen in the sample beside them, in the file, and in
// the PDF of a document that uses the theme.

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const FILE = 'house-theme.yml';
const DOC = '= The Guide\n\nToast, butter and orange Marmalade\n';
/** Far from every colour of the default theme. */
const COLOUR = 'B03A2E';
const RGB = [0xB0, 0x3A, 0x2E] as const;

const setting = (page: Page, key: string) => page.locator('#theme-design-panel').locator(`[data-setting="${key}"]`);

async function openTheme(page: Page, projectId: string): Promise<void> {
  await openProject(page, projectId);
  await page.getByTestId(`tree-node-${FILE}`).click();
  await expect(page.getByRole('tab', { name: 'Design' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
}

/** How much of the first page of the sample is drawn in the colour. */
function colouredInSample(page: Page): Promise<number> {
  return page
    .getByRole('region', { name: 'PDF preview' })
    .locator('canvas')
    .first()
    .evaluate((canvas, [red, green, blue]) => {
      if (!(canvas instanceof HTMLCanvasElement) || canvas.width === 0) return 0;
      const pixels = canvas.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
      let count = 0;
      for (let at = 0; at < pixels.length; at += 4) {
        if (Math.abs(pixels[at] - red) < 24 && Math.abs(pixels[at + 1] - green) < 24 && Math.abs(pixels[at + 2] - blue) < 24) count += 1;
      }
      return count;
    }, RGB);
}

test.describe('the Design view of a theme', () => {
  test.describe.configure({ timeout: 240_000 });
  test.beforeAll(ensureTestUser);

  let projectId: string;
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Theme Design ${Date.now()}`);
  });
  test.afterEach(async ({ page }) => {
    if (projectId) await cleanupProject(page, projectId);
  });

  test('changes colour, font, size and alignment, in the sample and in the exported PDF', async ({ page }) => {
    requirePdfTools();
    await createAdocFile(page, projectId, FILE, 'extends: default\n');
    await setMainFile(page, projectId, await createAdocFile(page, projectId, 'main.adoc', DOC));
    const saved = await page.request.put(`${API_URL}/api/projects/${projectId}/render-config`, { data: { pdfTheme: FILE } });
    expect(saved.ok()).toBe(true);

    await openTheme(page, projectId);
    await expect.poll(() => colouredInSample(page), { timeout: 120_000 }).toBe(0);
    await page.getByRole('button', { name: 'All settings' }).click();

    const colour = setting(page, 'base.font-color').getByRole('textbox');
    await expect(colour).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
    await colour.fill(COLOUR);
    await colour.press('Enter');
    await pickOption(setting(page, 'base.font-family').getByRole('combobox'), 'M+ 1mn');
    const size = setting(page, 'base.font-size').getByRole('spinbutton');
    await size.fill('20');
    await size.press('Enter');
    await pickOption(setting(page, 'base.text-align').getByRole('combobox'), 'Right');

    // Its first page has a few words only, and none of them was in this colour.
    await expect.poll(() => colouredInSample(page), { timeout: 120_000 }).toBeGreaterThan(50);
    await showThemeYaml(page);
    await expect.poll(() => getEditorText(page)).toMatch(
      /^extends: default\nbase:\n(?=[^]* {2}font-color: B03A2E\n)(?=[^]* {2}font-family: M\+ 1mn\n)(?=[^]* {2}font-size: 20\n)(?=[^]* {2}text-align: right\n)/,
    );

    // The document that uses the theme, opened anew.
    const scratch = mkdtempSync(path.join(tmpdir(), 'theme-design-'));
    try {
      await openProject(page, projectId);
      const button = page.getByRole('button', { name: /export to pdf/i });
      await expect(button).toBeEnabled({ timeout: 30_000 });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
      const pdf = path.join(scratch, 'guide.pdf');
      await download.saveAs(pdf);

      expect(pixelsNear(pdf, RGB)).toBeGreaterThan(100);
      expect(fontsOf(pdf)).toMatch(/mplus/i);
      const word = wordOf(pdf, 'Marmalade');
      // An A4 page is 595 pt wide, and the default size is 10.5.
      expect(word.left).toBeGreaterThan(400);
      expect(word.height).toBeGreaterThan(18);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test('undoes a change, and shows the line of a setting in the YAML', async ({ page }) => {
    const theme = 'extends: default\n# ours\nbase:\n  font-size: 12 # big\n';
    await createAdocFile(page, projectId, FILE, theme);
    await openTheme(page, projectId);
    const row = setting(page, 'base.font-size');
    const size = row.getByRole('spinbutton');
    await expect(size).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
    await row.getByRole('button', { name: /^More: / }).click();
    await expect(size).toHaveValue('12.5');
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(size).toHaveValue('12');

    await row.getByRole('button', { name: /^More for / }).click();
    await page.getByRole('menuitem', { name: 'Show in YAML' }).click();
    await expect(editorContent(page)).toBeFocused();
    await expect.poll(() => page.evaluate(() => getSelection()?.toString())).toContain('font-size: 12');
    await expect.poll(() => getEditorText(page)).toBe(theme);

    // The view that was used last is the one that opens.
    await page.reload();
    await page.getByTestId(`tree-node-${FILE}`).click();
    await expect(page.getByRole('tab', { name: 'YAML' })).toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
  });

  test('lets a viewer read the values and change nothing', async ({ page, browser }) => {
    await createAdocFile(page, projectId, FILE, 'extends: default\nbase:\n  font-size: 12\n  text-align: center\n');
    const viewer = await createViewerInProject(page, projectId);
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      await signIn(other, viewer.email, viewer.password);
      await openTheme(other, projectId);
      await expect(other.getByText('You can read this theme but not change it.')).toBeVisible();
      const size = setting(other, 'base.font-size').getByRole('spinbutton');
      await expect(size).toHaveValue('12');
      await expect(size).not.toBeEditable();
      const alignment = setting(other, 'base.text-align').getByRole('combobox');
      await expectChosen(alignment, 'Centre');
      await alignment.click({ force: true });
      await expect(other.getByRole('option')).toHaveCount(0);
      await expect(other.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
    } finally {
      await context.close();
    }
  });
});

test.describe('two members in one theme', () => {
  test.describe.configure({ timeout: 120_000 });
  test.beforeAll(ensureTestUser);

  test('one in Design and one in the YAML keep each other’s changes, and undo only their own', async ({ page, browser }) => {
    await signIn(page);
    const projectId = await createProject(page, `Theme Together ${Date.now()}`);
    const context = await browser.newContext();
    try {
      const theme = 'extends: default\n# ours\nbase:\n  font-size: 12 # big\n  font-color: 1A4E8A\n';
      await createAdocFile(page, projectId, FILE, theme);
      const editor = await addMemberToProject(page, projectId, 'editor');
      const other = await context.newPage();
      await signIn(other, editor.email, editor.password);
      await openTheme(page, projectId);
      await openProject(other, projectId);
      await openFile(other, FILE, 'big');
      await expect(editorContent(other)).toHaveAttribute('contenteditable', 'true', { timeout: EDITOR_EDITABLE_TIMEOUT });
      const size = setting(page, 'base.font-size').getByRole('spinbutton');
      await expect(size).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
      const both = async (text: string) => expect.poll(() => getEditorText(other)).toBe(text);

      // Both change something else.
      await size.fill('14');
      await typeAtEnd(other, 'link:\n  font-color: 0B7285');
      await size.press('Enter');
      const together = `${theme.replace('12', '14')}link:\n  font-color: 0B7285`;
      await both(together);
      await expect(setting(page, 'link.font-color').getByRole('textbox')).toHaveValue('0B7285');

      // A colour that is dragged is one step to undo, and the colleague's change stays.
      await setting(page, 'base.font-color').getByRole('button', { name: /Pick a colour$/ }).click();
      const area = page.getByRole('dialog').getByRole('slider').first();
      const box = await area.boundingBox();
      if (box === null) throw new Error('no colour area');
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      for (let step = 1; step <= 10; step += 1) await page.mouse.move(box.x + box.width / 2 + step * 5, box.y + box.height / 2 - step * 3);
      // Longer than a pause after which the file follows a drag.
      await page.waitForTimeout(600);
      for (let step = 11; step <= 15; step += 1) await page.mouse.move(box.x + box.width / 2 + step * 5, box.y + box.height / 2 - step * 3);
      await page.mouse.up();
      await expect.poll(() => getEditorText(other)).not.toContain('1A4E8A');
      await page.keyboard.press('Escape');
      const undo = page.getByRole('button', { name: 'Undo', exact: true });
      await undo.click();
      await both(together);
      await undo.click();
      await both(together.replace('14', '12'));
      await expect(undo).toHaveAttribute('aria-disabled', 'true');

      // Both change the same: the member is asked, and nothing is replaced before.
      await size.fill('16');
      await liveReplaceLine(other, 'font-size', 'font-size: 13 # big');
      await expect.poll(() => getEditorText(other)).toContain('font-size: 13 # big');
      await page.waitForTimeout(500);
      await size.press('Enter');
      const row = setting(page, 'base.font-size');
      await expect(row).toContainText('This changed to 13 while you entered 16.');
      await expect.poll(() => getEditorText(other)).toContain('font-size: 13 # big');
      await row.getByRole('button', { name: 'Use 16' }).click();
      await expect.poll(() => getEditorText(other)).toContain('font-size: 16 # big');
    } finally {
      await context.close();
      await cleanupProject(page, projectId);
    }
  });
});
