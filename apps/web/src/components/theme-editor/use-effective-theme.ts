'use client';

import { useMemo, useRef } from 'react';
import { effectiveSettings, readThemeSource, resolveThemeChain, type EffectiveSetting, type SettingFact, type ThemeSource } from '@asciidocollab/shared/theme';
import type { ProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import { useProjectFonts } from '@/hooks/use-project-fonts';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { themePalette } from '@/lib/theme-editing/theme-palette';
import type { ControlTheme } from './controls/value-field';

/** What the settings are worked out from. */
export interface EffectiveThemeInput {
  /** The theme's text at present. */
  readonly text: string;
  /** Its place in the project, with or without the leading slash the file tree gives it. */
  readonly path: string;
  /** The project, for the fonts in it. */
  readonly projectId?: string;
  /** The project's theme files, for the themes this one extends. */
  readonly themeFiles?: ProjectAuxiliaryTextCache;
  /** Every setting, with those of the enabled extensions. */
  readonly facts: readonly SettingFact[];
  /** Whether anything shows the settings. Without that, nothing is worked out. */
  readonly isNeeded: boolean;
}

/** The settings of a theme as controls show them. */
export interface EffectiveTheme {
  /** Every setting by dotted name. */
  readonly settings: ReadonlyMap<string, EffectiveSetting>;
  /** What the controls know about the theme. */
  readonly theme: ControlTheme;
  /** Why the text cannot be read at present. The settings are then those of the last text that could be. */
  readonly problem?: ThemeSource['problem'];
}

/**
 * Work out the settings of the open theme, for the controls that change them.
 *
 * @param input - The theme and what is around it.
 * @returns The settings, or undefined while nothing needs them or while no text could be read yet.
 */
export function useEffectiveTheme({ text, path, projectId, themeFiles, facts, isNeeded }: EffectiveThemeInput): EffectiveTheme | undefined {
  const themePath = path.replace(/^\/+/, '');
  const projectFonts = useProjectFonts(projectId, themePath);
  const getThemeFiles = themeFiles?.getAuxiliaryFiles;
  const version = themeFiles?.auxiliaryVersion;

  const source = useMemo(() => (isNeeded ? readThemeSource(text, facts) : undefined), [text, facts, isNeeded]);
  // While somebody types, the text cannot be read at every moment.
  const lastRead = useRef<{ readonly text: string; readonly source: ThemeSource }>(undefined);
  if (source !== undefined && source.problem === undefined) lastRead.current = { text, source };
  const read = isNeeded ? lastRead.current : undefined;

  const worked = useMemo(() => {
    if (read === undefined) return undefined;
    const chain = projectThemeChain(themePath, read.text, getThemeFiles?.() ?? {});
    const settings = effectiveSettings({ source: read.source, chain, facts });
    const { fontFamilies, values } = resolveThemeChain(chain).result;
    return { settings, theme: { families: fontFamilies, fonts: new Set(fontFamilies.map(({ name }) => name)), values, path: themePath, palette: themePalette(settings) } };
    // The files are behind a stable function, and the version says when one has changed.
  }, [read, themePath, getThemeFiles, version, facts]);

  const problem = source?.problem;
  return useMemo(
    () => (worked === undefined ? undefined : { settings: worked.settings, theme: { ...worked.theme, projectFonts }, ...(problem === undefined ? {} : { problem }) }),
    [worked, projectFonts, problem],
  );
}
