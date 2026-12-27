'use client';

import { useMemo, useRef } from 'react';
import { effectiveSettings, readThemeSource, resolveThemeChain, type EffectiveSetting, type SettingFact, type ThemeChain, type ThemeSource } from '@asciidocollab/shared/theme';
import type { ProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import { useProjectFonts } from '@/hooks/use-project-fonts';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { themesBasedOn } from '@/lib/theme-editing/parent-themes';
import { themePalette } from '@/lib/theme-editing/theme-palette';
import type { ControlTheme } from './controls/value-field';

/** What the settings are worked out from. */
export interface EffectiveThemeInput {
  /** The theme's text at present. */
  readonly text: string;
  /** Gives the last text that could be read, for while the present one cannot be. */
  readonly getReadable?: () => string | undefined;
  /** Its place in the project, with or without the leading slash the file tree gives it. */
  readonly path: string;
  /** The project, for the fonts in it. */
  readonly projectId?: string;
  /** The project's theme files, for the themes this one extends. */
  readonly themeFiles?: ProjectAuxiliaryTextCache;
  /** Every setting, with those of the enabled extensions. */
  readonly facts: readonly SettingFact[];
  /** The attributes that the project's options give every document, some of which win over a theme. */
  readonly projectOptions?: Readonly<Record<string, string>>;
  /** Whether anything shows the settings. Without that, nothing is worked out. */
  readonly isNeeded: boolean;
}

/** The settings of a theme as controls show them. */
export interface EffectiveTheme {
  /** The text that they are worked out from. */
  readonly text: string;
  /** The project's theme files, by project path. */
  readonly files: Readonly<Record<string, string>>;
  /** The paths of all files of the project, held or not, or `undefined` while they are not known. */
  readonly projectPaths: readonly string[] | undefined;
  /** Every setting by dotted name. */
  readonly settings: ReadonlyMap<string, EffectiveSetting>;
  /** What the controls know about the theme. */
  readonly theme: ControlTheme;
  /** What the file says, and where. */
  readonly source: ThemeSource;
  /** The theme with those it extends. */
  readonly chain: ThemeChain;
  /** Why the text cannot be read at present. The settings are then those of the last text that could be, or of an empty theme. */
  readonly problem?: ThemeSource['problem'];
}

const NO_PATHS: readonly string[] = [];
const NOTHING_READ: { readonly text: string; readonly source: ThemeSource } = { text: '', source: readThemeSource('') };

/**
 * Work out the settings of the open theme, for the controls that change them.
 *
 * @param input - The theme and what is around it.
 * @returns The settings, or undefined while nothing needs them.
 */
export function useEffectiveTheme({ text, getReadable, path, projectId, themeFiles, facts, projectOptions, isNeeded }: EffectiveThemeInput): EffectiveTheme | undefined {
  const themePath = path.replace(/^\/+/, '');
  const projectFonts = useProjectFonts(projectId, themePath);
  const getThemeFiles = themeFiles?.getAuxiliaryFiles;
  const version = themeFiles?.auxiliaryVersion;
  const projectPaths = themeFiles === undefined ? NO_PATHS : themeFiles.projectPaths;

  const source = useMemo(() => (isNeeded ? readThemeSource(text, facts) : undefined), [text, facts, isNeeded]);
  // While somebody types, the text cannot be read at every moment.
  const lastRead = useRef(NOTHING_READ);
  if (source?.problem !== undefined) {
    // It can have changed since the settings were needed last.
    const readable = getReadable?.() ?? lastRead.current.text;
    if (readable !== lastRead.current.text) lastRead.current = { text: readable, source: readThemeSource(readable, facts) };
  } else if (source !== undefined && source !== lastRead.current.source) lastRead.current = { text, source };
  const read = isNeeded ? lastRead.current : undefined;

  const worked = useMemo(() => {
    if (read === undefined) return undefined;
    const files = getThemeFiles?.() ?? {};
    const chain = projectThemeChain(themePath, read.text, files);
    const settings = effectiveSettings({ source: read.source, chain, facts, projectOptions });
    const { fontFamilies, values } = resolveThemeChain(chain).result;
    return { text: read.text, files, settings, source: read.source, chain, theme: { families: fontFamilies, fonts: new Set(fontFamilies.map(({ name }) => name)), values, path: themePath, palette: themePalette(settings) } };
    // The files are behind a stable function, and the version says when one has changed.
  }, [read, themePath, getThemeFiles, version, facts, projectOptions]);

  // Reads every theme of the project, so it waits for a file to change and not for each key.
  const basedOnThis = useMemo(() => (isNeeded ? themesBasedOn(themePath, getThemeFiles?.() ?? {}) : []), [isNeeded, themePath, getThemeFiles, version]);

  const problem = source?.problem;
  return useMemo(
    () => (worked === undefined ? undefined : { ...worked, projectPaths, theme: { ...worked.theme, projectFonts, basedOnThis }, ...(problem === undefined ? {} : { problem }) }),
    [worked, projectPaths, projectFonts, basedOnThis, problem],
  );
}
