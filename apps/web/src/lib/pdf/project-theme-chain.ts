/**
 * @file The themes a project's theme is made of, found among the files the page holds.
 *
 * `loadThemeChain` knows the renderer's order and reads nothing itself. This gives it the project: which
 * path a name stands for, checked by the one path check the app has, and the text at that path. The
 * sample, the previews and the exports all come here, so they agree on what a theme extends.
 */

import { loadThemeChain, type ThemeChain } from '@asciidocollab/shared/theme';
import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';

/**
 * Find the path a theme means by a name in `extends`. The renderer reads `%` as it is written, so it is
 * kept from being decoded.
 *
 * @param fromPath - Project path of the theme with the name in it.
 * @param target - The name, for a file.
 * @returns The project path, or `undefined` when the path check refuses the name.
 */
export function parentThemePath(fromPath: string, target: string): string | undefined {
  const resolved = resolveSandboxedPath(fromPath, target.replaceAll('%', '%25'));
  return resolved.ok ? resolved.path : undefined;
}

/**
 * Find every theme a project's theme is made of.
 *
 * @param path - Project path of the selected theme.
 * @param text - Its text, which may be newer than the one in `files`.
 * @param files - The project files held at present, by project path.
 * @returns The themes in the order they are applied. One that is not among the files is `missing`.
 */
export function projectThemeChain(path: string, text: string, files: Readonly<Record<string, string>>): ThemeChain {
  return loadThemeChain({
    path,
    text,
    resolvePath: parentThemePath,
    readTheme: (target) => {
      if (target === path) return text;
      return Object.hasOwn(files, target) ? files[target] : undefined;
    },
  });
}

/**
 * The project files a theme extends, directly or through another.
 *
 * @param chain - The themes it is made of.
 * @param files - The files the chain was found in.
 * @returns Their text by project path, without the selected theme.
 */
export function parentThemeFiles(chain: ThemeChain, files: Readonly<Record<string, string>>): Record<string, string> {
  const selected = chain.entries.at(-1)?.path;
  return Object.fromEntries(
    chain.entries.flatMap(({ path }) => (path !== undefined && path !== selected && Object.hasOwn(files, path) ? [[path, files[path]]] : [])),
  );
}

/**
 * The project files a theme extends that are not held yet.
 *
 * @param chain - The themes it is made of.
 * @returns Their project paths, which may name files the project does not have.
 */
export function missingThemePaths(chain: ThemeChain): string[] {
  return chain.entries.flatMap(({ path, state }) => (state === 'missing' && path !== undefined ? [path] : []));
}
