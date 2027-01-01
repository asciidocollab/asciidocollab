import { screen, within, type BoundFunctions, type queries } from '@testing-library/react';

/** The page that the HTML preview shows the document on. */
export function previewPage(): Document {
  const frame = screen.getByTestId<HTMLIFrameElement>('preview-frame');
  if (frame.contentDocument === null) throw new Error('The preview has no page.');
  return frame.contentDocument;
}

/** The stylesheet of that page. */
export function previewCss(): string {
  return previewPage().querySelector('style')?.textContent ?? '';
}

/** Queries for what is on that page. */
export function inPreview(): BoundFunctions<typeof queries> {
  return within(previewPage().body);
}
