'use client';

/**
 * @file Drives the theme editor's sample preview from the theme text being edited.
 *
 * Two behaviours make this its own hook rather than a call to {@link usePdfPreview}.
 *
 * **A broken theme must not blank the preview.** Half of every keystroke sequence leaves YAML
 * momentarily invalid — typing `font-color:` produces a line with no value, deleting a quote leaves
 * an unterminated string. If each of those reached the renderer, the preview would spend most of its
 * time showing an error for a document the author is in the middle of writing correctly. So the
 * snapshot is only rebuilt from text that PARSES, and the last good one is held otherwise (FR-015).
 * The parse failure is still reported — it is surfaced beside the preview, not instead of it.
 *
 * **Continuous typing must not queue one render per keystroke.** `usePdfPreview` already debounces
 * on snapshot identity, so the coalescing here is to avoid handing it a NEW snapshot object for text
 * that is semantically unchanged: the snapshot is memoised on the last theme text that parsed, which
 * means a burst of keystrokes ending where it started schedules no render at all (Principle XIII).
 */
import { useDeferredValue, useEffect, useMemo, useRef } from 'react';
import type {
  PdfExtensionBundle,
  ProjectSnapshot,
  RenderDiagnostic,
  RenderError,
} from '@asciidocollab/asciidoc-pdf';
import { judgeName, readThemeSource, resolveThemeChain, type ThemeChain } from '@asciidocollab/shared/theme';
import { usePdfPreview } from '@/hooks/use-pdf-preview';
import { useReferencedAssets } from '@/hooks/use-referenced-assets';
import type { ProjectAssetCache } from '@/hooks/use-project-asset-cache';
import type { ProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import type { SnapshotFile } from '@/lib/pdf/build-project-snapshot';
import { resolveSandboxedPath } from '@/lib/asciidoc/sandbox-path';
import { collectReferencedAssetPaths, isFontPath } from '@/lib/pdf/collect-referenced-assets';
import { missingFiles } from '@/lib/theme-editing/project-fonts';
import { missingThemePaths, parentThemeFiles, projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { PDF_RENDER_INTRINSIC_ATTRIBUTES } from '@/lib/asciidoc/render-intrinsics';
import {
  THEME_PREVIEW_FIGURE,
  THEME_PREVIEW_FIGURE_PATH,
  THEME_PREVIEW_SAMPLE_PATH,
  themePreviewSample,
} from '@/lib/pdf/theme-preview-sample';

/** The path the edited theme is mounted at for the preview render. */
export const THEME_PREVIEW_THEME_PATH = 'preview-theme.yml';

/**
 * What the callout-glyph warning names as its subject.
 *
 * `resource` is normally a file path, but this warning is about a SETTING rather than a file — the
 * theme's inherited font catalogue — and naming the theme file would read as "this file is missing",
 * which it is not.
 */
const THEME_CONUM_RESOURCE = 'callout numbers';

/** No project files, for a theme opened outside a project. */
const NO_FILES: Readonly<Record<string, string>> = {};

/** No paths, to ask for every file that the renderer does not have itself. */
const NO_PATHS: ReadonlySet<string> = new Set();

/** No role chosen. */
const NO_ROLES: readonly string[] = [];

/** No converter extensions. A shared constant so the default keeps a stable snapshot identity. */
const NO_EXTENSIONS: readonly string[] = [];

/**
 * Separator for the extension-list cache key below.
 *
 * A NUL, because it is the one character an extension id can never contain, so two different lists
 * can never join to the same key. Written as an escape and named here rather than inlined as a raw
 * byte, which is what it used to be: a literal NUL in the source made this file BINARY to `grep`,
 * `ripgrep`, `file` and every diff tool — searches for text plainly present in it silently returned
 * nothing, which is a bad way to lose an afternoon.
 */
const EXTENSION_KEY_SEPARATOR = '\0';

/** Why the preview is showing older output than the editor's current text. */
export interface ThemeParseProblem {
  /** The parser's message, as shown to the author. */
  readonly message: string;
  /** 1-based line the problem was reported against, when the parser located one. */
  readonly line?: number;
}

/** The theme preview's state, shaped for the preview panel. */
export interface UseThemePreviewResult {
  /** The most recent successfully rendered sample, or undefined before the first render. */
  pdf?: Blob;
  /** True while a render is in flight. */
  isRendering: boolean;
  /** Non-fatal per-resource diagnostics from the latest render (a missing font, say). */
  diagnostics: readonly RenderDiagnostic[];
  /** The last whole-render failure, or undefined when the latest render succeeded. */
  error?: RenderError;
  /**
   * Set when the CURRENT editor text does not parse. The preview below it is the last one that did,
   * so this is the signal that what is on screen is behind the editor — not that rendering failed.
   */
  parseProblem?: ThemeParseProblem;
}

/**
 * Build the snapshot that renders the sample document under a theme.
 *
 * The DOCUMENT is self-contained — the sample and its figure are constants from this module, so every
 * participant previews the same pages and the preview cannot be perturbed by what the project happens
 * to contain (FR-026b). The figure is SVG, and so is carried in `files` as text rather than as a
 * binary asset.
 *
 * The THEME's own resources are not, and must not be: a theme whose whole purpose is to apply a brand
 * typeface is unjudgeable if the one thing it does cannot be seen. Any font the theme names is
 * fetched from the project and mounted here, so the preview shows the typeface the export will embed.
 *
 * The theme is mounted at its REAL project path, which is load-bearing rather than tidy. A theme's
 * font references resolve relative to the theme file's own directory, so a theme at
 * `branding/house.yml` naming `fonts/brand.ttf` means `branding/fonts/brand.ttf`. Mounting the theme
 * at a synthetic root path would resolve that to `fonts/brand.ttf` — a different file, or no file —
 * and the preview would silently fall back to a built-in face while the export used the real one.
 *
 * The files it extends are mounted beside it for the same reason: without one of them the renderer
 * drops the whole theme.
 */
function buildThemeSnapshot(
  themeText: string,
  themePath: string,
  parents: Readonly<Record<string, string>>,
  enabledExtensions: readonly string[],
  fontAssets: readonly SnapshotFile[],
  role: string | undefined,
): ProjectSnapshot {
  const binaryAssets: Record<string, Uint8Array> = {};
  const fontPaths: string[] = [];
  for (const asset of fontAssets) {
    if (asset.kind !== 'binary') continue;
    binaryAssets[asset.path] = asset.bytes;
    // A picture the theme names is mounted too, but listing it as a font makes the engine reject it
    // as one and add its folder to the font path.
    if (isFontPath(asset.path)) fontPaths.push(asset.path);
  }

  return {
    files: {
      ...parents,
      [THEME_PREVIEW_SAMPLE_PATH]: themePreviewSample(role),
      [THEME_PREVIEW_FIGURE_PATH]: THEME_PREVIEW_FIGURE,
      [themePath]: themeText,
    },
    binaryAssets,
    rootPath: THEME_PREVIEW_SAMPLE_PATH,
    openPath: THEME_PREVIEW_SAMPLE_PATH,
    themePath,
    fontPaths,
    // The PDF intrinsics, not the html5 ones. These reach the engine as API attributes, which
    // override the document header — and the sample declares `:doctype: book`. Seeding
    // `doctype: article` here rendered the sample as an article, so the preview had no title page
    // and no chapters, and the two extensions that hook that furniture
    // (`title-block-document-details`, `per-chapter-contents`) appeared to do nothing when switched
    // on. The parity fixture renders this same text from a manifest with `attributes: {}`, so it
    // rendered a book and passed while the app's own preview did not.
    attributes: Object.fromEntries(PDF_RENDER_INTRINSIC_ATTRIBUTES),
    enabledExtensions,
  };
}

/** The first of some roles that the finished theme has and a document can use. Any other would change nothing in the sample. */
function usableRole(roles: readonly string[], chain: ThemeChain): string | undefined {
  if (roles.length === 0) return undefined;
  const { values } = resolveThemeChain(chain).result;
  return roles.find((name) => judgeName('role', name) === undefined && [...values.keys()].some((key) => key.startsWith(`role_${name}_`)));
}

/**
 * Whether a theme document is well-formed enough to hand to the renderer.
 *
 * Only STRUCTURE is judged here. Whether a key exists or a value is a legal colour is the linter's
 * question (`theme-diagnostics.ts`), and a theme full of unknown keys still renders — the renderer
 * ignores them. Blocking the preview on those would stop an author seeing their work over a warning.
 *
 * @param themeText - The theme document as currently written.
 * @returns Null when it parses, or the problem when it does not.
 */
export function themeParseProblem(themeText: string): ThemeParseProblem | null {
  return readThemeSource(themeText).problem ?? null;
}

/**
 * The project-relative paths of every resource the theme names, resolved against the theme's own
 * location.
 *
 * Resolved against the REAL theme path, not a synthetic one: a theme's font references are relative
 * to the directory the theme lives in, so `branding/house.yml` naming `fonts/brand.ttf` means
 * `branding/fonts/brand.ttf`. Resolving against a root-mounted stand-in would name a different file.
 *
 * A reference the sandbox refuses never reaches here: `collectReferencedAssetPaths` drops remote and
 * project-escaping targets, so this can only ever name paths inside the project.
 *
 * @param themeText - The theme document as currently written.
 * @param themePath - The theme's project-relative path.
 * @param parents - The project files it extends, whose fonts and pictures it uses as well.
 * @returns The referenced paths, sorted.
 */
export function themeResourcePaths(
  themeText: string,
  themePath: string,
  parents: Readonly<Record<string, string>> = NO_FILES,
): string[] {
  return collectReferencedAssetPaths({
    files: { ...parents, [themePath]: themeText },
    attributes: new Map([['pdf-theme', themePath]]),
  });
}

/** The font files that a theme needs. */
interface NeededFonts {
  /** Their project paths. */
  readonly paths: readonly string[];
  /** Whether the PDF is known to stop without them. */
  readonly stopsPdf: boolean;
}

/**
 * Find the font files without which the PDF of a theme cannot be made. It loads every font that is declared in the
 * end, used or not, and none that another one replaced or that only a comment names.
 *
 * @param referenced - Every resource path the theme and its parents name.
 * @param themePath - The project path of the open theme.
 * @param chain - The theme with those it extends.
 * @returns The project paths and whether the PDF stops without them, which is unknown when a parent cannot be read.
 */
function neededFonts(referenced: readonly string[], themePath: string, chain: ThemeChain): NeededFonts {
  const { result, broken, refusal } = resolveThemeChain(chain);
  if (broken || refusal !== undefined) return { paths: referenced.filter((path) => isFontPath(path)), stopsPdf: false };
  const written = new Set(result.fontFamilies.flatMap((family) => missingFiles(family, themePath, NO_PATHS)));
  return { paths: [...written].filter((path) => isFontPath(path)).map((path) => projectPathOf(path, themePath)), stopsPdf: true };
}

/** The project path of a file that a theme names, or the name itself when it leads out of the project. */
function projectPathOf(written: string, themePath: string): string {
  const read = resolveSandboxedPath(themePath, written);
  return read.ok ? read.path : written;
}

/** Why a file that is beside a theme this one is based on may not be found. */
const FOLDER_OF_FILES = 'Files are looked for from the folder of the open theme, also those of a theme it is based on.';

/** What is known of the files that a theme names. */
interface ThemeResources {
  /** Every resource path the theme and its parents name. */
  readonly referenced: readonly string[];
  /** The paths that are in the sample. */
  readonly available: ReadonlySet<string>;
  /**
   * Whether a file has been asked for and answered.
   *
   * @param path - Its project path.
   */
  readonly isAnswered: (path: string) => boolean;
  /** The files of the project, or `undefined` while they are not known. */
  readonly projectPaths: ReadonlySet<string> | undefined;
}

/**
 * Warn about files the theme needs that are not in the sample, once it is known that they do not come.
 *
 * A file on its way is not mentioned: telling a member to take out a font that is there would harm the theme.
 *
 * @param resources - The files, and what is known of them.
 * @param fonts - The fonts among them that the PDF needs.
 * @returns One warning per missing file, in path order.
 */
function unresolvedThemeResources({ referenced, available, isAnswered, projectPaths }: ThemeResources, fonts: NeededFonts): RenderDiagnostic[] {
  // Only what is referenced is ever asked for: a path that leads out of the project gets no answer.
  const asked = new Set(referenced);
  const needed = new Set([...referenced.filter((path) => !isFontPath(path)), ...fonts.paths]);
  return [...needed]
    .filter((path) => !available.has(path) && (!asked.has(path) || isAnswered(path)))
    .toSorted()
    .map((resource): RenderDiagnostic => {
      const isFont = isFontPath(resource);
      // Without the list of files, a failed download does not tell that there is no such file.
      const isAbsent = projectPaths !== undefined && !projectPaths.has(resource);
      const problem = isAbsent ? 'is named by this theme but is not in the project at that path' : 'could not be loaded from the project';
      const effect = isFont && fonts.stopsPdf ? 'The PDF cannot be made without it.' : 'The sample is made without it.';
      const remedy = isFont && fonts.stopsPdf ? 'Add the file there, or take the font out of the theme.' : 'Add the file there to see it applied.';
      return {
        severity: 'warning',
        code: isFont ? 'font-unavailable' : 'unsupported-image',
        resource,
        message: `${resource} ${problem}. ${effect} ${isAbsent ? `${remedy} ${FOLDER_OF_FILES}` : 'Reload the page to try again.'}`,
      };
    });
}

/**
 * Warn when the theme's callout numbers will render as `¬` instead of the circled digits.
 *
 * MEASURED, not predicted. Rendering the sample's callouts through the real engine gives:
 * `extends: default` → `①②`; `extends: base` → `¬¬`; no `extends` key at all → `¬`. The cause is the
 * font catalogue, not the callouts: `base` supplies the built-in AFM faces (Times-Roman, Courier),
 * which have no circled digits, and a theme that extends nothing inherits no catalogue either. The
 * engine reports NOTHING for this — it renders happily — so without this the author sees only the
 * strange character and has no way to find out why.
 *
 * Both callouts collapse to the SAME `¬`, which is why this is worth a warning rather than being
 * cosmetic: `<1>` and `<2>` become indistinguishable, so the list below the block can no longer be
 * matched to the lines it annotates.
 *
 * Deliberately silent when the theme, or one it extends, declares a `font_catalog`: it may well name a font that
 * has the glyphs, and this cannot know without reading the font file. Under-warning is the correct
 * failure here — see `theme-diagnostics.ts`, which is built around not crying wolf.
 *
 * The advice is `extends: default` and NOT "point `conum.font-family` at a font that has them",
 * which reads as the obvious fix and is wrong: on a base-extending theme there is no catalogue to
 * name a font from, so it fails the whole render with `Prawn::Errors::UnknownFont`.
 *
 * @param chain - The theme being previewed, with every theme it extends.
 * @returns A single warning, or nothing when the theme inherits a real font catalogue.
 */
export function unavailableCalloutGlyphs(chain: ThemeChain): RenderDiagnostic[] {
  // The renderer drops a theme it cannot read completely, and its own default theme has the glyphs.
  if (chain.broken) return [];
  if (chain.entries.some(({ theme }) => theme !== undefined && theme.fontFamilies.length > 0)) return [];

  return [
    {
      severity: 'warning' as const,
      code: 'missing-glyph' as const,
      resource: THEME_CONUM_RESOURCE,
      message:
        'Callout numbers render as ¬ under this theme, and every callout gets the same character, ' +
        'so they cannot be told apart. Its fonts are the built-in AFM faces, which have no circled ' +
        'digits. Use `extends: default`, or declare a font catalogue with a font that has them.',
    },
  ];
}

/** How long to wait before a theme that did not arrive is asked for again. It doubles each time, up to the longest. */
const FIRST_RETRY_MS = 2000;
const LONGEST_RETRY_MS = 60_000;

/**
 * Render the built-in sample document under the theme currently being edited.
 *
 * @param currentText - The live theme document text from the editor.
 * @param isEnabled - False while the preview pane is closed; cancels pending renders.
 * @param enabledExtensions - Converter extensions to load, already with any held-out one removed by
 *   the comparison control. Defaults to none, which is what a theme opened outside a project gets.
 * @param extensions - The catalogue and Ruby source backing those ids.
 * @param themePathInTree - The theme's path in the project, with or without the leading slash the
 *   file tree gives it. Its font references resolve against it. Defaults to a root-mounted stand-in for a theme opened outside a project.
 * @param assets - The project's asset cache, so fonts the theme names are fetched and embedded.
 *   Omitted outside a project, where the preview falls back to built-in faces.
 * @param themeFiles - The project's theme files, so that the sample is drawn with every theme this one
 *   extends and follows their changes. Omitted outside a project.
 * @param roles - The role to show in a line of its own, and what it was called before. The first that the
 *   theme has is shown.
 * @returns The preview state, including the last good render when the current text does not parse.
 */
export function useThemePreview(
  currentText: string,
  isEnabled: boolean,
  enabledExtensions: readonly string[] = NO_EXTENSIONS,
  extensions?: PdfExtensionBundle,
  themePathInTree: string = THEME_PREVIEW_THEME_PATH,
  assets?: ProjectAssetCache,
  themeFiles?: ProjectAuxiliaryTextCache,
  roles: readonly string[] = NO_ROLES,
): UseThemePreviewResult {
  // The file tree roots its paths at the project (`/themes/house.yml`). A render snapshot names files
  // without that slash, and the engine silently uses its own theme when it cannot find the named one.
  const themePath = themePathInTree.replace(/^\/+/, '');
  // The control that made the change is drawn first. All of the below is of the same text, one moment later.
  const themeText = useDeferredValue(currentText);
  const problem = useMemo(() => themeParseProblem(themeText), [themeText]);

  // The last text that parsed. A ref rather than state: updating it must not itself cause a render,
  // and it is only ever read while computing the snapshot below.
  const lastGoodText = useRef<string>(problem === null ? themeText : '');
  if (problem === null) lastGoodText.current = themeText;
  const renderedText = lastGoodText.current;

  // Keyed on the CONTENTS of the extension list, not its identity: the caller derives it per render
  // (filtering the held-out one out), so a fresh array with the same ids must not schedule a render.
  const extensionKey = enabledExtensions.join(EXTENSION_KEY_SEPARATOR);

  // The files are held behind a stable function, so the version is what says that one has changed.
  const getThemeFiles = themeFiles?.getAuxiliaryFiles;
  const themeFilesVersion = themeFiles?.auxiliaryVersion;
  const loadThemeParents = themeFiles?.loadThemeParents;
  const { chain, held } = useMemo(() => {
    const files = getThemeFiles?.() ?? NO_FILES;
    return { chain: projectThemeChain(themePath, renderedText, files), held: files };
  }, [renderedText, themePath, getThemeFiles, themeFilesVersion]);

  // A theme that is being typed can name a file that no stored theme names.
  const missingKey = missingThemePaths(chain).join('\n');
  const projectPaths = themeFiles?.projectPaths;
  const whenListed = themeFiles?.whenAuxiliaryFilesLoaded;
  useEffect(() => {
    if (!isEnabled || missingKey === '' || loadThemeParents === undefined || whenListed === undefined) return;
    let isOver = false;
    let wait = FIRST_RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const unread = await loadThemeParents(themePath, renderedText);
      const isListed = (await whenListed()) !== undefined;
      if (isOver || (isListed && unread.length === 0)) return;
      timer = setTimeout(() => void ask(), wait);
      wait = Math.min(wait * 2, LONGEST_RETRY_MS);
    };
    void ask();
    return () => {
      isOver = true;
      clearTimeout(timer);
    };
    // `renderedText` is left out: another text matters only when it extends something else.
  }, [isEnabled, missingKey, themePath, loadThemeParents, whenListed, projectPaths, themeFilesVersion]);

  // Kept while the contents stay the same, since every change to any file of the project gives new ones.
  const currentParents = parentThemeFiles(chain, held);
  const parentsKey = JSON.stringify(currentParents);
  const parents = useMemo(() => currentParents, [parentsKey]);

  // Memoised on the text that will actually be rendered, so keystrokes that leave the theme
  // unparseable — or that undo each other — hand `usePdfPreview` the SAME object and schedule nothing.
  // The fonts this theme names, fetched from the project through the SAME cache the document preview
  // and the export use — so a font already fetched for one is not fetched again for the other.
  const referenced = useMemo(
    () => themeResourcePaths(renderedText, themePath, parents),
    [renderedText, themePath, parents],
  );
  const fontAssets = useReferencedAssets(assets, referenced, isEnabled);

  const role = useMemo(() => usableRole(roles, chain), [roles, chain]);

  const snapshot = useMemo(
    () =>
      buildThemeSnapshot(
        renderedText,
        themePath,
        parents,
        extensionKey === '' ? NO_EXTENSIONS : extensionKey.split(EXTENSION_KEY_SEPARATOR),
        fontAssets,
        role,
      ),
    [renderedText, themePath, parents, extensionKey, fontAssets, role],
  );

  // No `changedPaths`: that is the WARM re-render path, which rewrites only the named files. On the
  // first render it would leave the sample document out of the VFS entirely and the engine would
  // report the root document as missing. The snapshot is a few small files, so repopulating them costs
  // nothing worth risking that for.
  const preview = usePdfPreview({
    snapshot,
    isEnabled,
    ...(extensions === undefined ? {} : { extensions }),
  });

  // Derived from the text that is actually ON SCREEN in the preview, not the editor's latest — a
  // warning about a font in a version the author cannot see would be unattributable.
  const available = useMemo(
    () => new Set(fontAssets.map((asset: SnapshotFile) => asset.path)),
    [fontAssets],
  );
  const assetsSettled = assets?.assetsSettled;
  const assetVersion = assets?.assetVersion;
  // Outside a project there are no files at all.
  const listed = useMemo(() => (themeFiles !== undefined && projectPaths === undefined ? undefined : new Set(projectPaths)), [themeFiles === undefined, projectPaths]);
  // On its own, so that the chain is not worked out again for each file that arrives.
  const fonts = useMemo(() => neededFonts(referenced, themePath, chain), [referenced, themePath, chain]);
  const unresolved = useMemo(
    () =>
      unresolvedThemeResources(
        { referenced, available, isAnswered: (path) => assetsSettled?.([path]) !== false, projectPaths: listed },
        fonts,
      ),
    // The version is what says that a file was answered: the function stays the same.
    [referenced, available, assetsSettled, assetVersion, listed, fonts],
  );
  // Same principle as the font warning above: derived from `renderedText`, the version actually on
  // screen, so it always describes the PDF the author is looking at.
  const calloutGlyphs = useMemo(() => unavailableCalloutGlyphs(chain), [chain]);
  const diagnostics = useMemo(
    () => [...unresolved, ...calloutGlyphs, ...preview.diagnostics],
    [unresolved, calloutGlyphs, preview.diagnostics],
  );

  return {
    pdf: preview.pdf,
    isRendering: preview.isRendering,
    diagnostics,
    error: preview.error,
    ...(problem === null ? {} : { parseProblem: problem }),
  };
}
