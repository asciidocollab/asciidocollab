/**
 * @file Which file of the project a theme means by a path in it.
 */
import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';

/**
 * Find the project file that a theme names for a font or in `extends`. The renderer reads `%` as it is
 * written, so `My%20Font.ttf` is not `My Font.ttf`, as it would be in a document.
 *
 * @param fromPath - Project path of the theme from whose folder the renderer looks.
 * @param written - The path as the theme has it.
 * @returns The project path, or `undefined` when the path check refuses it, which it does for every escape.
 */
export function pathNamedInTheme(fromPath: string, written: string): string | undefined {
  const resolved = resolveSandboxedPath(fromPath, written.replaceAll('%', '%25'));
  return resolved.ok ? resolved.path : undefined;
}
