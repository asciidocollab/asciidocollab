import type { PreviewStyleValue } from '@/components/preview-style-control';
import { collectAppFontFaceCss } from '@/lib/html-export/app-fonts';
import { buildPage, composeExportCss } from '@/lib/html-export/build-standalone-html';
import { ASCIIDOCOLLAB_CSS, DARK_TOKENS_CSS, LIGHT_TOKENS_CSS, PRINT_CSS } from '@/lib/html-export/export-css.generated';

/**
 * @file The page that shows a document in the app: the page of the exported HTML file, in a frame.
 *
 * The frame keeps the document to itself. Its styles, forms and dialogs work as in the exported file, and
 * reach nothing of the app around it.
 */

/** What the page does not do, whatever the document says: run a script, send a form, show another page. */
const POLICY = [
  "script-src 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
].join('; ');

const POLICY_SELECTOR = 'meta[http-equiv="Content-Security-Policy"]';

/**
 * What the frame may do. Scripts are allowed here and refused by the page's own policy: without the first,
 * Safari does not tell the app about a click in the frame either.
 */
export const PREVIEW_SANDBOX = 'allow-same-origin allow-scripts allow-popups allow-popups-to-escape-sandbox';

/** The page before it has a document. Its policy comes first, so that it holds for all that follows. */
export const EMPTY_PREVIEW_PAGE = buildPage({
  head: [`<meta http-equiv="Content-Security-Policy" content="${POLICY}">`],
  body: [],
});

/** The surroundings of the sheet of paper, as the PDF preview draws them. The sheet is never wider than the pane. */
const PRINT_SURROUNDINGS_CSS = `
html {
  scrollbar-gutter: stable;
  background: linear-gradient(hsl(var(--muted) / 0.3) 0 0) hsl(var(--background));
}
body { padding: 1rem; }
.adoc-export-page {
  margin: 0 auto;
  border-radius: 0.125rem;
  box-shadow: 0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1);
}`;

/**
 * Whether a frame holds the preview's page, written by the app, complete and with its policy. Nothing of a document goes into any
 * other page.
 *
 * @param page - The document of the frame, or null when it cannot be reached.
 * @returns Whether a document may be shown in it.
 */
export function isPreviewPage(page: Document | null | undefined): page is Document {
  return page?.URL === 'about:srcdoc' && page.readyState === 'complete' && page.head.querySelector(POLICY_SELECTOR) !== null;
}

/**
 * The stylesheet of the page: that of the exported file, or that of the Print style, which no file has.
 *
 * @param style - The style to dress the document in.
 * @param isDark - Whether the app is dark.
 * @returns The stylesheet.
 */
export function previewPageCss(style: PreviewStyleValue, isDark: boolean): string {
  if (style === 'print') {
    // The app's stylesheet has rules for every style, such as those of an include that is not shown.
    return [isDark ? DARK_TOKENS_CSS : LIGHT_TOKENS_CSS, ASCIIDOCOLLAB_CSS, PRINT_CSS, PRINT_SURROUNDINGS_CSS].join('\n');
  }
  // The fonts come last: a file may only name what it carries, while the app serves them to this page.
  return `${composeExportCss({ style, theme: isDark ? 'dark' : 'light' })}\n${collectAppFontFaceCss(style)}`;
}
