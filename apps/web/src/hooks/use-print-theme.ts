'use client';

import { useMemo } from 'react';
import type { ThemeChain } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { missingThemeOf, themePathOf } from '@/lib/pdf/document-theme';

/** The theme the Print preview applies, with every theme it extends. */
export interface PrintTheme {
  /** Its path in the project, which names it in a message. */
  readonly themePath?: string;
  /** Its text as the preview holds it, with what the editor has not saved. */
  readonly themeText?: string;
  /** The themes it is made of. The same object is kept until the text of a theme file changes. */
  readonly themeChain?: ThemeChain;
  /** The name of the theme the document asks for, where there is none of that name. */
  readonly missingTheme?: string;
}

/** A name a theme file can have, whether the renderer is able to extend it or not. */
const YAML_FILE = /\.ya?ml$/i;

/**
 * Find the theme the Print preview applies.
 *
 * The files are a new object after every change to the document being typed, and reading the themes again
 * each time would put that work on every keystroke. So the chain follows the text of the theme files
 * and nothing else.
 *
 * @param files - The text files the preview holds, or `null` while the Print style is not shown.
 * @param header - The attributes at the end of the header of the document, which name the theme.
 * @param projectPaths - The paths of all files of the project, or `undefined` while they are not known.
 * @returns The theme and what it is made of, or an empty result when there is none to apply.
 */
export function usePrintTheme(files: Readonly<Record<string, string>> | null, header: ReadonlyMap<string, string>, projectPaths?: readonly string[]): PrintTheme {
  const themePath = useMemo(() => (files === null ? undefined : themePathOf(header, Object.keys(files))), [files, header]);
  const themeText = themePath === undefined ? undefined : files?.[themePath];
  const missingTheme = useMemo(
    () => (files === null || projectPaths === undefined ? undefined : missingThemeOf(header, projectPaths)),
    [files, header, projectPaths],
  );
  const themeFiles = useMemo(
    () => JSON.stringify(Object.fromEntries(Object.entries(files ?? {}).filter(([path]) => YAML_FILE.test(path)))),
    [files],
  );
  return useMemo(() => {
    if (themePath === undefined || themeText === undefined) return missingTheme === undefined ? {} : { missingTheme };
    const held: Record<string, string> = JSON.parse(themeFiles);
    return { themePath, themeText, themeChain: projectThemeChain(themePath, themeText, held) };
  }, [themePath, themeText, themeFiles, missingTheme]);
}
