/**
 * @file The font files that come with the PDF renderer, which a theme can name without having them.
 */

import { BUNDLED_THEMES } from '@asciidocollab/shared/theme';

/** What the path of a font starts with that comes with the renderer. */
export const RENDERER_FONTS = 'GEM_FONTS_DIR';

const FILES: ReadonlySet<string> = new Set(
  [...BUNDLED_THEMES.values()].flatMap((theme) => [...theme.matchAll(/GEM_FONTS_DIR\/([\w.-]+)/g)].map(([, file]) => file)),
);

/**
 * Whether the renderer has a font file itself. It looks among its own files last, also for one that is
 * named without their folder.
 *
 * @param written - The file, as a theme names it.
 * @returns False for a name in that folder which it does not have, too.
 */
export function isRendererFont(written: string): boolean {
  return FILES.has(written.startsWith(`${RENDERER_FONTS}/`) ? written.slice(RENDERER_FONTS.length + 1) : written);
}
