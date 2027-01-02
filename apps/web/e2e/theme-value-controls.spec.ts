import { expect, test, type Page } from '@playwright/test';
import { createAdocFile, editorContent, EDITOR_EDITABLE_TIMEOUT, getEditorText, openFile, openProject } from './helpers/editor';
import { cleanupProject, createProject, createViewerInProject, signIn } from './helpers/test-project';
import { ensureTestUser } from './helpers/test-user';

// A theme is changed in its YAML with the control of a value, by mouse and by keyboard, and nothing but the
// text of that value differs afterwards.

const FILE = 'house-theme.yml';
const THEME = [
  'extends: default',
  '# The look of the house',
  'page:',
  '  size: bananas  # to be decided',
  'base:',
  '  font-family: Noto Serif',
  '  font-color: 1A4E8A # our blue',
  '  font-size: 11',
  'heading:',
  '  font-style: bold',
  '',
].join('\n');

const change = (page: Page, name: string) => page.getByRole('button', { name: `Change ${name}`, exact: true });
const popup = (page: Page) => page.getByTestId('theme-value-popup');
const expectFile = (page: Page, text: string) => expect.poll(() => getEditorText(page)).toBe(text);

test.describe('the controls in the YAML of a theme', () => {
  test.describe.configure({ timeout: 90_000 });
  test.beforeAll(ensureTestUser);

  let projectId: string;
  test.beforeEach(async ({ page }) => {
    await signIn(page);
    projectId = await createProject(page, `Theme Values ${Date.now()}`);
    await createAdocFile(page, projectId, FILE, THEME);
  });
  test.afterEach(async ({ page }) => {
    if (projectId) await cleanupProject(page, projectId);
  });

  async function openTheme(page: Page): Promise<void> {
    await openProject(page, projectId);
    await openFile(page, FILE, 'our blue');
  }
  /** Open the theme and wait until it can be changed, which is once the shared document is there. */
  async function openThemeToChange(page: Page): Promise<void> {
    await openTheme(page);
    await expect(editorContent(page)).toHaveAttribute('contenteditable', 'true', { timeout: EDITOR_EDITABLE_TIMEOUT });
  }

  test('change a colour, a font, a size and a word with the mouse', async ({ page }) => {
    await openThemeToChange(page);

    await change(page, 'Text, colour').click();
    await popup(page).getByRole('button', { name: 'Use 333333' }).click();
    await expectFile(page, THEME.replace('1A4E8A', "'333333'"));
    await page.keyboard.press('Escape');

    await change(page, 'Text, font').click();
    await popup(page).getByRole('option', { name: 'M+ 1mn' }).click();
    await page.keyboard.press('Escape');

    await change(page, 'Text, size').click();
    await popup(page).getByRole('button', { name: /^More/ }).click();
    await page.keyboard.press('Escape');

    await change(page, 'Headings, All levels, style').click();
    await popup(page).getByRole('option', { name: 'Italic', exact: true }).click();
    await page.keyboard.press('Escape');

    const changed = THEME.replace('1A4E8A', "'333333'").replace('Noto Serif', 'M+ 1mn').replace('font-size: 11', 'font-size: 11.5').replace('bold', 'italic');
    await expectFile(page, changed);

    // It is the file that changed, which is there for everybody.
    await page.reload();
    await openFile(page, FILE, 'M+ 1mn');
    await expectFile(page, changed);
  });

  test('change the same with the keyboard alone, and undo it', async ({ page }) => {
    await openThemeToChange(page);
    const lines = THEME.split('\n');
    const openAt = async (text: string) => {
      await editorContent(page).focus();
      await page.keyboard.press('Control+Home');
      for (let line = lines.findIndex((candidate) => candidate.includes(text)); line > 0; line -= 1) await page.keyboard.press('ArrowDown');
      await page.keyboard.press('Alt+Enter');
      await expect(popup(page)).toBeVisible();
    };

    await openAt('font-style');
    await page.keyboard.press('i');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(popup(page)).toBeHidden();
    await expectFile(page, THEME.replace('bold', 'italic'));
    // The cursor is where it was, so typing goes on there.
    await expect(editorContent(page)).toBeFocused();
    await page.keyboard.press('Control+z');
    await expectFile(page, THEME);

    await openAt('font-size');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.press('Escape');
    await expectFile(page, THEME.replace('font-size: 11', 'font-size: 11.5'));

    await openAt('font-color');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Escape');
    await expect.poll(() => getEditorText(page)).not.toContain('1A4E8A');
    await expect.poll(() => getEditorText(page)).toMatch(/font-color: [\dA-F]{6} # our blue/);
  });

  test('stay alone on the screen, without the explanation that hovering brings', async ({ page }) => {
    await openThemeToChange(page);
    const explanation = page.locator('.cm-tooltip-hover');
    // What is said about the sample moves the text below it, also from under the mouse.
    const sample = page.getByRole('region', { name: 'PDF preview' }).locator('canvas').first();
    await expect(sample.or(page.getByText(/could not be rendered with this theme|is not accepted here/))).toBeVisible({ timeout: 60_000 });
    for (const name of ['Text, colour', 'Page, size']) {
      await change(page, name).hover();
      await expect(explanation).toBeVisible();
      await change(page, name).click();
      await expect(popup(page)).toBeVisible();
      await expect(explanation).toBeHidden();
      await page.keyboard.press('Escape');
      await page.mouse.move(0, 0);

      // A press before the explanation has come. It must not come afterwards either.
      await change(page, name).click();
      await expect(popup(page)).toBeVisible();
      await page.waitForTimeout(1000);
      await expect(explanation).toBeHidden();
      await page.keyboard.press('Escape');
      await page.mouse.move(0, 0);
    }
  });

  test('are shown at the line of a search result, whatever view the theme was left in', async ({ page }) => {
    const cursor = page.getByText(/^Ln \d+, Col \d+$/);
    await openProject(page, projectId);
    await page.getByRole('tab', { name: /search/i }).click();
    const results = page.getByTestId('search-view');
    await page.getByLabel('Search query').fill('font');
    await results.getByText('our blue').click();
    await expect(editorContent(page)).toBeVisible({ timeout: 15_000 });
    await expect(cursor).toHaveText(/^Ln 7, /);

    await page.getByRole('tab', { name: 'Design' }).click();
    await results.getByText('bold').click();
    await expect(editorContent(page)).toBeVisible();
    await expect(cursor).toHaveText(/^Ln 10, /);
  });

  test('leave a wrong value alone until the member chooses', async ({ page }) => {
    await openThemeToChange(page);
    await change(page, 'Page, size').click();
    await expect(popup(page)).toContainText('“bananas” is not accepted here');
    await page.keyboard.press('Escape');
    await expectFile(page, THEME);

    await change(page, 'Page, size').click();
    await popup(page).getByRole('option', { name: 'A5', exact: true }).click();
    await expectFile(page, THEME.replace('bananas', 'A5'));
    await expect(popup(page)).not.toContainText('not accepted');

    await popup(page).getByRole('button', { name: 'Reset to default (A4)' }).click();
    await expect(popup(page)).toBeHidden();
    await expectFile(page, THEME.replace('page:\n  size: bananas', ''));
  });

  test('choose one of several values in a list, which leaves the popup open', async ({ page }) => {
    await openThemeToChange(page);
    await editorContent(page).focus();
    await page.keyboard.press('Control+End');
    await page.keyboard.insertText('table:\n  grid-style: [dashed, solid]\n');
    await change(page, 'Tables, Whole table, inner line style').click();
    const columns = popup(page).getByRole('combobox', { name: /columns$/ });
    await columns.click();
    await expect(page.getByRole('option', { name: 'Dotted' })).toBeInViewport({ ratio: 1 });
    // A press beside the list closes the list, and no more than that.
    await popup(page).click({ position: { x: 5, y: 5 } });
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(popup(page)).toBeVisible();

    await columns.click();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await expect(popup(page)).toBeVisible();

    await columns.click();
    await page.getByRole('option', { name: 'Dotted' }).click();
    await expectFile(page, `${THEME}table:\n  grid-style: [dashed, dotted]\n`);
    await expect(popup(page)).toBeVisible();
  });

  test('let a viewer read a value and change nothing', async ({ page, browser }) => {
    const viewer = await createViewerInProject(page, projectId);
    const context = await browser.newContext();
    try {
      const other = await context.newPage();
      await signIn(other, viewer.email, viewer.password);
      await openTheme(other);
      await change(other, 'Text, colour').click();
      await expect(popup(other)).toContainText('You can read this theme but not change it.');
      await expect(popup(other).getByRole('textbox')).toHaveValue('1A4E8A');
      await expect(popup(other).getByRole('slider')).toHaveCount(0);
      await other.keyboard.press('Escape');
      await expectFile(other, THEME);
    } finally {
      await context.close();
    }
  });
});
