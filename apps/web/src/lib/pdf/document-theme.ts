import { themeFilePaths } from '@asciidocollab/asciidoc-core';
import { BUNDLED_THEMES } from '@asciidocollab/shared/theme';
import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';

/** How the name of a file ends. Asciidoctor PDF takes any other name for that of a theme. */
export const THEME_FILE = /\.ya?ml$/i;

/** The folder of the document, which a render of a project always starts in its root. */
const DOCUMENT_FOLDER = /^\{docdir\}(?:\/+|$)/;

/**
 * Finds the theme file of a document, as Asciidoctor PDF looks for it: from the root of the project, or from the folder
 * the document sets for its themes.
 *
 * @param header - The attributes at the end of the header. An empty `pdf-theme` is that of a document which leaves the
 *   choice to the app, and without one the document wants no theme.
 * @param paths - The files of the project.
 * @returns The path of the file: the first theme of the project where the document leaves the choice. Undefined for a theme
 *   that comes with Asciidoctor PDF, and for a file the project does not have, which no other one takes the place of.
 */
export function themePathOf(header: ReadonlyMap<string, string>, paths: readonly string[]): string | undefined {
  const name = header.get('pdf-theme')?.trim();
  if (name === undefined) return undefined;
  if (name === '') return themeFilePaths(paths)[0];
  const folder = header.get('pdf-themesdir')?.replace(DOCUMENT_FOLDER, '');
  if (folder === undefined && !THEME_FILE.test(name)) return undefined;
  const file = THEME_FILE.test(name) ? name : `${name}-theme.yml`;
  const path = resolveSandboxedPath('', folder && !DOCUMENT_FOLDER.test(file) ? `${folder}/${file}` : file.replace(DOCUMENT_FOLDER, ''));
  return path.ok && paths.includes(path.path) ? path.path : undefined;
}

/**
 * Finds the theme a document asks for in vain. Asciidoctor PDF takes its default one then.
 *
 * @param header - The attributes at the end of the header.
 * @param paths - All files of the project.
 * @returns The name of the theme as the document has it, or undefined where the theme is there or none is asked for.
 */
export function missingThemeOf(header: ReadonlyMap<string, string>, paths: readonly string[]): string | undefined {
  const name = header.get('pdf-theme')?.trim();
  if (name === undefined || name === '' || themePathOf(header, paths) !== undefined) return undefined;
  return BUNDLED_THEMES.has(name) && !header.has('pdf-themesdir') ? undefined : name;
}

/**
 * Reads the attributes a project sets as those a document without a header ends up with.
 *
 * @param attributes - Them, each of which can end in the `@` that lets a document change it.
 * @returns Their values, with an empty `pdf-theme` where they do not name one.
 */
export const headerOf = (attributes: ReadonlyMap<string, string>): ReadonlyMap<string, string> =>
  new Map([['pdf-theme', ''], ...[...attributes].map(([name, value]) => [name, value.endsWith('@') ? value.slice(0, -1) : value] as const)]);
