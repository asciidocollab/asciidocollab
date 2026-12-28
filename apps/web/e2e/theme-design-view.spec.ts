import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { DEFAULT_THEME_YAML } from '@asciidocollab/shared/theme';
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

/** How much of a drawn page is in the colour. */
function coloured(canvas: Locator): Promise<number> {
  return canvas.evaluate((element, [red, green, blue]) => {
    if (!(element instanceof HTMLCanvasElement) || element.width === 0) return 0;
    const pixels = element.getContext('2d')?.getImageData(0, 0, element.width, element.height).data ?? [];
    let count = 0;
    for (let at = 0; at < pixels.length; at += 4) {
      if (Math.abs(pixels[at] - red) < 24 && Math.abs(pixels[at + 1] - green) < 24 && Math.abs(pixels[at + 2] - blue) < 24) count += 1;
    }
    return count;
  }, RGB);
}

const samplePages = (page: Page) => page.getByRole('region', { name: 'PDF preview' }).locator('canvas');

/** How much of the first page of the sample is drawn in the colour. */
const colouredInSample = (page: Page): Promise<number> => coloured(samplePages(page).first());

/** Looks through the sample for the page with a text, a screen at each call, as only pages in view are drawn. */
async function colouredBeside(page: Page, text: string): Promise<number> {
  const sample = page.getByRole('region', { name: 'PDF preview' });
  const drawn = sample.locator('div:has(> canvas)').filter({ hasText: text });
  if ((await drawn.count()) > 0) return coloured(drawn.first().locator('canvas'));
  await sample.getByLabel('Rendered PDF pages').hover();
  await page.mouse.wheel(0, 700);
  return 0;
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

  test('keeps a value or lets it follow while the theme it is based on changes', async ({ page, context }) => {
    await createAdocFile(page, projectId, 'parent-theme.yml', 'extends: default\nbase:\n  font-size: 14\nlink:\n  font-color: 0B7285\n');
    await createAdocFile(page, projectId, FILE, 'extends: ./parent-theme.yml\nbase:\n  font-size: 14\nlink:\n  font-color: 0B7285\n');
    await openTheme(page, projectId);
    const design = page.locator('#theme-design-panel');
    await expect(design.getByRole('combobox', { name: 'Based on' })).toHaveText(/parent-theme\.yml/, { timeout: 20_000 });
    await design.getByRole('button', { name: '2 values equal to parent-theme.yml' }).click();
    const colour = design.getByRole('checkbox', { name: /Links › Colour/ });
    await expect(colour).toBeEnabled({ timeout: EDITOR_EDITABLE_TIMEOUT });
    await colour.check();
    await design.getByRole('button', { name: 'Let 1 follow' }).click();
    await expect(design.getByRole('button', { name: '1 value equal to parent-theme.yml' })).toBeVisible();
    await page.getByRole('button', { name: 'All settings' }).click();

    const other = await context.newPage();
    await openProject(other, projectId);
    await openFile(other, 'parent-theme.yml');
    await liveReplaceLine(other, 'font-size: 14', '  font-size: 16');
    await liveReplaceLine(other, 'font-color: 0B7285', '  font-color: B03A2E');

    // One followed, and the other stayed.
    await expect(setting(page, 'link.font-color').getByRole('textbox')).toHaveValue('B03A2E', { timeout: 30_000 });
    await expect(setting(page, 'base.font-size').getByRole('spinbutton')).toHaveValue('14');
    await expect(design.getByRole('button', { name: /equal to/ })).toHaveCount(0);
  });

  test('replaces a missing parent, after a look at what changes', async ({ page }) => {
    await createAdocFile(page, projectId, FILE, 'extends: ./gone-theme.yml\nbase:\n  font-size: 17\n');
    await openTheme(page, projectId);
    const design = page.locator('#theme-design-panel');
    await expect(design.getByText(/gone-theme\.yml is not in this project/)).toBeVisible({ timeout: 20_000 });
    const parent = design.getByRole('combobox', { name: 'Based on' });
    await expect(parent).toBeEnabled({ timeout: EDITOR_EDITABLE_TIMEOUT });
    // The first is the default theme of the renderer.
    await parent.click();
    await page.getByRole('option').first().click();
    const dialog = page.getByRole('dialog', { name: 'Base this theme on another one' });
    await expect(dialog.getByRole('row', { name: /Text › Size 10\.5 pt 17 pt/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Base it on this' }).click();
    await expect(design.getByText(/is not in this project/)).toHaveCount(0);
    await showThemeYaml(page);
    await expect.poll(() => getEditorText(page)).toBe('extends: default\nbase:\n  font-size: 17\n');
  });

  test('turns a full copy into a theme that has only what differs', async ({ page }) => {
    // A theme that is based on nothing, as new ones were until now.
    await createAdocFile(page, projectId, FILE, DEFAULT_THEME_YAML.replace('font_color: 428BCA', 'font_color: B03A2E'));
    await openTheme(page, projectId);
    const design = page.locator('#theme-design-panel');
    await design.getByRole('button', { name: 'Base it on the default theme' }).click({ timeout: EDITOR_EDITABLE_TIMEOUT });
    const dialog = page.getByRole('dialog', { name: 'Base this theme on another one' });
    await dialog.getByRole('button', { name: 'Base it on this' }).click();
    const equal = design.getByRole('button', { name: /^\d+ values equal to the default theme$/ });
    await equal.click();
    await design.getByRole('button', { name: 'Select all' }).click();
    await design.getByRole('button', { name: /^Let \d+ follow$/ }).click();
    await expect(equal).toHaveCount(0);
    await expect(setting(page, 'link.font-color').getByRole('textbox')).toHaveValue('B03A2E');
  });

  test('finds any setting: by its part, beside the same setting of other parts, and by a word', async ({ page }) => {
    await createAdocFile(page, projectId, FILE, 'extends: default\nheading:\n  font-color: 1A4E8A\n');
    await openTheme(page, projectId);
    const design = page.locator('#theme-design-panel');
    await page.getByRole('button', { name: 'All settings' }).click();
    const levels = design.getByRole('group', { name: 'Headings: which part' });
    await levels.getByRole('button', { name: '2', exact: true }).click();
    const colour = setting(page, 'heading.h2-font-color').getByRole('textbox');
    await expect(colour).toBeEditable({ timeout: EDITOR_EDITABLE_TIMEOUT });
    await colour.fill(COLOUR);
    await colour.press('Enter');

    await levels.getByRole('button', { name: 'All levels' }).click();
    await setting(page, 'heading.font-color').getByRole('button', { name: /^Compare / }).click();
    await expect(setting(page, 'heading.h2-font-color').getByRole('textbox')).toHaveValue(COLOUR);
    await expect(setting(page, 'heading.h3-font-color').getByRole('textbox')).toBeVisible();

    await design.getByRole('searchbox').fill('contents');
    await expect(design.getByRole('heading', { level: 3 }).filter({ hasText: 'Contents' })).toBeVisible();
    await expect(design.getByRole('region', { name: 'Headings' })).toHaveCount(0);
    await showThemeYaml(page);
    await expect.poll(() => getEditorText(page)).toBe(`extends: default\nheading:\n  font-color: 1A4E8A\n  h2-font-color: ${COLOUR}\n`);
  });

  test('adds a role, seen in the sample and in a document that uses it', async ({ page }) => {
    requirePdfTools();
    await createAdocFile(page, projectId, FILE, 'extends: default\n');
    await setMainFile(page, projectId, await createAdocFile(page, projectId, 'main.adoc', '= The Guide\n\nToast and [.house-red]#Marmalade#\n'));
    const saved = await page.request.put(`${API_URL}/api/projects/${projectId}/render-config`, { data: { pdfTheme: FILE } });
    expect(saved.ok()).toBe(true);
    await openTheme(page, projectId);
    await page.getByRole('button', { name: 'All settings' }).click();
    const roles = page.locator('#theme-design-panel').getByRole('region', { name: 'Roles' });
    await roles.getByRole('button', { name: 'Add role' }).click({ timeout: EDITOR_EDITABLE_TIMEOUT });
    const name = roles.getByRole('textbox', { name: 'Name of the new role' });
    await expect(name).toBeFocused();
    await name.fill('house_red');
    await expect(roles.getByText('The PDF cannot use an underscore in this name. Use a hyphen.')).toBeVisible();
    await name.fill('house-red');
    await name.press('Enter');
    // Thin letters have hardly a pixel in their full colour.
    const size = setting(page, 'role.house-red.font-size').getByRole('spinbutton');
    await size.fill('24');
    await size.press('Enter');
    const colour = setting(page, 'role.house-red.font-color').getByRole('textbox');
    await colour.fill(COLOUR);
    await colour.press('Enter');
    await expect.poll(() => colouredBeside(page, 'has the role “house-red”'), { timeout: 150_000, intervals: [400] }).toBeGreaterThan(50);

    const scratch = mkdtempSync(path.join(tmpdir(), 'theme-role-'));
    try {
      await openProject(page, projectId);
      const button = page.getByRole('button', { name: /export to pdf/i });
      await expect(button).toBeEnabled({ timeout: 30_000 });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
      const pdf = path.join(scratch, 'guide.pdf');
      await download.saveAs(pdf);
      expect(pixelsNear(pdf, RGB)).toBeGreaterThan(50);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });

  test('finds a role among many, renames it and takes that back, also in a narrow panel', async ({ page }) => {
    const names = Array.from({ length: 30 }, (_, index) => `style-${index + 1}`);
    const theme = `extends: default\nrole:\n${names.map((name) => `  ${name}:\n    font-size: 9\n`).join('')}`;
    await createAdocFile(page, projectId, FILE, theme);
    await page.setViewportSize({ width: 900, height: 800 });
    await openTheme(page, projectId);
    const design = page.locator('#theme-design-panel');
    const role = design.getByRole('button', { name: /^Role: / });
    await role.click({ timeout: 20_000 });
    const field = page.getByRole('combobox', { name: 'Search roles' });
    await field.fill('27');
    await expect(page.getByRole('option')).toHaveCount(1);
    await field.press('Enter');
    await expect(role).toHaveAccessibleName('Role: style-27');

    await design.getByRole('button', { name: 'Rename style-27' }).click({ timeout: EDITOR_EDITABLE_TIMEOUT });
    const name = design.getByRole('textbox', { name: 'New name for style-27' });
    await name.fill('house-red');
    await name.press('Enter');
    await expect(role).toHaveAccessibleName('Role: house-red');
    // Nothing of the panel is cut off at its side.
    expect(await design.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(role).toHaveAccessibleName('Role: style-27');
    await role.click();
    await field.fill('house');
    await expect(page.getByText('Nothing matches “house”.')).toBeVisible();
  });

  test('uses a font that was uploaded in the page, also in a theme that is based on this one', async ({ page }) => {
    requirePdfTools();
    await createAdocFile(page, projectId, FILE, 'extends: default\n');
    await createAdocFile(page, projectId, 'report-theme.yml', `extends: ./${FILE}\n`);
    await setMainFile(page, projectId, await createAdocFile(page, projectId, 'main.adoc', DOC));
    const saved = await page.request.put(`${API_URL}/api/projects/${projectId}/render-config`, { data: { pdfTheme: 'report-theme.yml' } });
    expect(saved.ok()).toBe(true);
    await openTheme(page, projectId);
    const fonts = path.join(__dirname, '../../../site/video/sample-project/themes');
    await page.getByTestId('upload-files-input').setInputFiles(['Regular', 'Bold'].map((style) => path.join(fonts, `IBMPlexSans-${style}.ttf`)));
    await expect(page.getByTestId('tree-node-IBMPlexSans-Bold.ttf')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'All settings' }).click();
    const font = setting(page, 'base.font-family');
    await expect(font.getByRole('combobox')).toBeEnabled({ timeout: EDITOR_EDITABLE_TIMEOUT });
    await pickOption(font.getByRole('combobox'), 'IBM Plex Sans');
    await expect(font).toContainText('Text in italic is shown in normal.');

    const scratch = mkdtempSync(path.join(tmpdir(), 'theme-font-'));
    try {
      await openProject(page, projectId);
      const button = page.getByRole('button', { name: /export to pdf/i });
      await expect(button).toBeEnabled({ timeout: 30_000 });
      const [download] = await Promise.all([page.waitForEvent('download', { timeout: 120_000 }), button.click()]);
      const pdf = path.join(scratch, 'guide.pdf');
      await download.saveAs(pdf);
      expect(fontsOf(pdf)).toMatch(/plex/i);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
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
