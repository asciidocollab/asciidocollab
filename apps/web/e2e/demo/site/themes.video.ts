import { expect, test } from '@playwright/test';
import { CAST, backstage, prepareCast, sessionOf, stageProject } from './cast';
import { Clip, type Layout } from './recorder';
import { dressPreview, lineWith, openFile, pdfArea, previewSettled, turnTo } from './stage';

const CHAPTER = '05-formulas.adoc';
const HEADING = 'Writing formulas';
const THEME = 'guide-theme.yml';

test('themes', async ({ browser }) => {
  test.setTimeout(400_000);
  await prepareCast(browser);
  const owner = await backstage(browser, CAST.anaRita);
  const projectId = await stageProject(owner, []);
  await owner.context().close();

  const clip = new Clip('themes');
  const ana = await clip.addActor(browser, 'Ana Rita', sessionOf(CAST.anaRita), `/dashboard/projects/${projectId}`);
  const { page } = ana;
  await openFile(page, CHAPTER, HEADING);
  await dressPreview(page);
  await page.waitForTimeout(3000);

  const design = page.locator('#theme-design-panel');
  const only: Layout = { kind: 'single', actor: 'Ana Rita' };
  await clip.start();

  await clip.step('s1', only, async () => {
    await page.waitForTimeout(700);
    // Until the theme's fonts are there, the preview says they are missing.
    await ana.showClick(page.getByTestId(`tree-node-${THEME}`));
    await clip.cut(async () => {
      await page.getByTestId(`tree-node-${THEME}`).click();
      await expect(design).toBeVisible();
      await previewSettled(page);
      await turnTo(page, 4);
    });
    await page.waitForTimeout(1500);
  });

  await clip.step('s2', only, async () => {
    const colour = design.locator('[data-setting="heading.font-color"]');
    await colour.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await ana.click(colour.getByRole('button', { name: /Pick a colour/ }));
    await page.waitForTimeout(1200);
    await page.keyboard.press('Escape');
    const code = colour.getByRole('textbox');
    await ana.click(code);
    await page.keyboard.press('Control+a');
    await ana.type('8A2F4E');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await clip.cut(() => previewSettled(page));
    await ana.focusOn(await pdfArea(page), () => page.waitForTimeout(1500));
  });

  await clip.step('s3', only, async () => {
    await ana.click(design.getByRole('searchbox'));
    await ana.type('align');
    await page.waitForTimeout(700);
    const align = design.locator('[data-setting="heading.text-align"]');
    await align.evaluate((row) => row.scrollIntoView({ block: 'center' }));
    await ana.click(align.getByRole('button', { name: /^About/ }));
    await page.waitForTimeout(2200);
    await page.keyboard.press('Escape');
    await ana.click(align.getByRole('combobox'));
    await ana.click(page.getByRole('option', { name: 'Centre' }));
    await page.waitForTimeout(500);
    await clip.cut(() => previewSettled(page));
    await ana.focusOn(await pdfArea(page), () => page.waitForTimeout(1500));
  });

  await clip.step('s4', only, async () => {
    await ana.click(page.getByTestId(`tree-node-${CHAPTER}`));
    await clip.cut(async () => {
      await expect(lineWith(page, HEADING)).toBeVisible();
      await page.getByTestId('preview-mode-pdf').click();
      await previewSettled(page);
      await turnTo(page, 21);
    });
    await page.waitForTimeout(900);
    await ana.focusOn(await pdfArea(page), () => page.waitForTimeout(2600));
  });
  await clip.finish();
});
