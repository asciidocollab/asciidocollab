'use client';

import { useMemo } from 'react';
import type { ThemeChain } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { resolveProjectTheme, type ProjectTheme } from '@/lib/print-preview/resolve-project-theme';

/** The theme the Print preview applies, with every theme it extends. */
export interface PrintTheme extends ProjectTheme {
  /** The themes it is made of. The same object is kept until the text of a theme file changes. */
  readonly themeChain?: ThemeChain;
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
 * @param declaredThemePath - The theme the project selects, if it selects one.
 * @returns The theme and what it is made of, or an empty result when there is none to apply.
 */
export function usePrintTheme(files: Readonly<Record<string, string>> | null, declaredThemePath: string): PrintTheme {
  const { themePath, themeText } = useMemo<ProjectTheme>(
    () => (files === null ? {} : resolveProjectTheme({ files, declaredThemePath })),
    [files, declaredThemePath],
  );
  const themeFiles = useMemo(
    () => JSON.stringify(Object.fromEntries(Object.entries(files ?? {}).filter(([path]) => YAML_FILE.test(path)))),
    [files],
  );
  return useMemo(() => {
    if (themePath === undefined || themeText === undefined) return {};
    const held: Record<string, string> = JSON.parse(themeFiles);
    return { themePath, themeText, themeChain: projectThemeChain(themePath, themeText, held) };
  }, [themePath, themeText, themeFiles]);
}
