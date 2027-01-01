import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { pickOption } from './select';

/**
 * The page that the HTML preview shows the document on.
 *
 * @param page - The page with the preview open.
 */
export function previewFrame(page: Page): FrameLocator {
  return page.getByTestId('preview-frame').contentFrame();
}

/**
 * The rendered document in the HTML preview.
 *
 * @param page - The page with the preview open.
 */
export function previewContent(page: Page): Locator {
  return previewFrame(page).getByTestId('asciidoc-output');
}

/**
 * What scrolls in the HTML preview.
 *
 * @param page - The page with the preview open.
 */
export function previewScroller(page: Page): Locator {
  return previewFrame(page).locator('html');
}

/**
 * The sheet of the Print style as it is drawn, scaled to the pane.
 *
 * @param page - The page with the preview open.
 */
export function printSheet(page: Page): Locator {
  return previewFrame(page).getByTestId('print-page-viewport');
}

/**
 * How far below the top edge of the preview a block stands, in CSS pixels; negative above that edge.
 *
 * @param block - The block, in the rendered document.
 */
export function distanceFromTop(block: Locator): Promise<number> {
  return block.evaluate((element) => element.getBoundingClientRect().top);
}

/** The preview styles, by stored value, with the label each is offered under. */
const STYLE_LABELS = { asciidocollab: 'Asciidocollab', asciidoctor: 'Asciidoctor', print: 'Print' } as const;

/**
 * Switches the open HTML preview to a style. A wide preview offers the styles side by side, a narrow
 * one in a drop-down.
 *
 * @param page - The page with the preview open.
 * @param style - The style to show.
 */
export async function selectPreviewStyle(page: Page, style: keyof typeof STYLE_LABELS): Promise<void> {
  const button = page.getByTestId(`preview-style-${style}`);
  const dropDown = page.getByTestId('preview-style');
  await expect(button.or(dropDown)).toBeVisible();
  const isNarrow = await dropDown.isVisible();
  await (isNarrow ? pickOption(dropDown, STYLE_LABELS[style]) : button.click());
  await expect(previewContent(page)).toHaveAttribute('data-preview-style', style);
}
