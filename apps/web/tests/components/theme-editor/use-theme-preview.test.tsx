import { act, renderHook } from '@testing-library/react';
import { usePdfPreview } from '@/hooks/use-pdf-preview';
import {
  THEME_PREVIEW_THEME_PATH,
  themeParseProblem,
  unavailableCalloutGlyphs,
  useThemePreview,
} from '@/components/theme-editor/use-theme-preview';
import {
  THEME_PREVIEW_FIGURE_PATH,
  THEME_PREVIEW_SAMPLE_PATH,
} from '@/lib/pdf/theme-preview-sample';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { themeSeedContent } from '@/lib/pdf/theme-seed';
import type { ProjectSnapshot } from '@asciidocollab/asciidoc-pdf';
import type { SnapshotFile } from '@/lib/pdf/build-project-snapshot';
import { DEFAULT_THEME_YAML, type ThemeChain } from '@asciidocollab/shared/theme';
import type { ProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import type { ProjectAssetCache } from '@/hooks/use-project-asset-cache';

jest.mock('@/hooks/use-pdf-preview', () => ({ usePdfPreview: jest.fn() }));

const mockPreview = usePdfPreview as jest.MockedFunction<typeof usePdfPreview>;

/** The snapshots handed to usePdfPreview, in call order. */
function snapshots(): (ProjectSnapshot | null)[] {
  // The hook accepts a function as well, for a snapshot that takes long to capture. That of a theme does not.
  return mockPreview.mock.calls.map(([{ snapshot }]) => {
    if (typeof snapshot === 'function') throw new TypeError('This is no snapshot yet.');
    return snapshot;
  });
}

beforeEach(() => {
  mockPreview.mockReset();
  mockPreview.mockReturnValue({ isRendering: false, diagnostics: [] });
});

describe('themeParseProblem', () => {
  it('accepts a well-formed theme', () => {
    expect(themeParseProblem('page:\n  layout: landscape')).toBeNull();
  });

  it('accepts an empty theme', () => {
    expect(themeParseProblem('')).toBeNull();
  });

  it('accepts a theme full of keys the renderer will ignore', () => {
    // Unknown keys are the linter's business. Blocking the preview on them would stop an author
    // seeing their work over a warning.
    expect(themeParseProblem('made-up:\n  nonsense: 1')).toBeNull();
  });

  it('reports structurally broken YAML', () => {
    const problem = themeParseProblem('page:\n  layout: "unterminated');
    expect(problem).not.toBeNull();
    expect(problem?.message.length).toBeGreaterThan(0);
  });

  it('locates the problem when the parser can', () => {
    const problem = themeParseProblem('page:\n\tlayout: landscape');
    expect(problem?.line).toBeGreaterThan(0);
  });

  it('rejects a theme that is not a set of settings', () => {
    expect(themeParseProblem('just a string')?.message).toMatch(/not a single value/);
    expect(themeParseProblem('- one\n- two')?.message).toMatch(/not a list/);
  });
});

describe('useThemePreview — snapshot', () => {
  it('renders the sample document under the edited theme', () => {
    renderHook(() => useThemePreview('page:\n  layout: landscape', true));
    const [snapshot] = snapshots();
    expect(snapshot?.rootPath).toBe(THEME_PREVIEW_SAMPLE_PATH);
    expect(snapshot?.themePath).toBe(THEME_PREVIEW_THEME_PATH);
    expect(snapshot?.files[THEME_PREVIEW_THEME_PATH]).toBe('page:\n  layout: landscape');
  });

  it('mounts only its own constants and the theme, so the project cannot perturb the preview', () => {
    // The exact set, not a subset: the point of the assertion is that nothing from the PROJECT can
    // reach the preview, which a subset check would not catch.
    renderHook(() => useThemePreview('page:', true));
    expect(Object.keys(snapshots()[0]?.files ?? {}).toSorted()).toEqual(
      [THEME_PREVIEW_SAMPLE_PATH, THEME_PREVIEW_FIGURE_PATH, THEME_PREVIEW_THEME_PATH].toSorted(),
    );
    expect(snapshots()[0]?.binaryAssets).toEqual({});
  });

  it('mounts the figure the sample references, at the path it references', () => {
    // The sample names this path in an `image::` macro; a mismatch renders a missing-image box that
    // the author would read as a broken theme.
    renderHook(() => useThemePreview('page:', true));
    expect(snapshots()[0]?.files[THEME_PREVIEW_FIGURE_PATH]).toMatch(/^<svg /);
  });

  it('never asks for a warm re-render, which would omit the sample from the VFS', () => {
    // Regression: passing `changedPaths` made the FIRST render rewrite only the theme, so the sample
    // document was never written and the engine reported the root document as missing.
    renderHook(() => useThemePreview('page:', true));
    expect(mockPreview.mock.calls[0][0].changedPaths).toBeUndefined();
  });

  it('passes the enabled flag through so a closed pane cancels rendering', () => {
    renderHook(() => useThemePreview('page:', false));
    expect(mockPreview.mock.calls[0][0].isEnabled).toBe(false);
  });

  it('leaves the sample its declared doctype instead of forcing one', () => {
    // Regression, and a visible one. The snapshot's attributes reach the engine as API attributes,
    // which OVERRIDE the document header. This seeded the html5 intrinsic set — including
    // `doctype: article` — so the sample's `:doctype: book` was overridden and the preview had no
    // title page and no chapters. The two extensions that hook exactly that furniture,
    // `title-block-document-details` and `per-chapter-contents`, therefore appeared to do nothing
    // at all when an author switched them on.
    //
    // Invisible to the parity suite: the `theme-editing` fixture renders this same sample text from
    // a manifest declaring `attributes: {}`, so the fixture rendered a book and matched its
    // reference while the app's own preview rendered an article.
    renderHook(() => useThemePreview('page:', true));
    const [snapshot] = snapshots();
    expect(snapshot?.attributes.doctype).toBeUndefined();
    expect(snapshot?.attributes.backend).toBe('pdf');
    expect(snapshot?.attributes['backend-html5']).toBeUndefined();
  });
});

describe('useThemePreview — the chosen role', () => {
  const THEME = 'extends: default\nrole:\n  brand:\n    font-color: 1A4E8A\n  my_role:\n    font-size: 9\n';
  const lineFor = (...roles: string[]) => {
    renderHook(() => useThemePreview(THEME, true, undefined, undefined, undefined, undefined, undefined, roles));
    return /has the role “(.*)”/.exec(snapshots()[0]?.files[THEME_PREVIEW_SAMPLE_PATH] ?? '')?.[1];
  };

  it.each([
    ['one of this theme', ['brand'], 'brand'],
    ['one of its parent', ['lead'], 'lead'],
    ['the old name after a rename was undone', ['house', 'brand'], 'brand'],
    ['none that has no look yet', ['house'], undefined],
    ['none that the PDF cannot use', ['my_role'], undefined],
    ['none before one is chosen', [], undefined],
  ])('shows %s', (_, roles, shown) => {
    expect(lineFor(...roles)).toBe(shown);
  });
});

describe('useThemePreview — coalescing', () => {
  it('hands the same snapshot object back for unchanged text', () => {
    // Snapshot identity is what schedules a render, so a re-render for an unrelated reason must not
    // queue one.
    const { result, rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: landscape' },
    });
    expect(result.current.isRendering).toBe(false);
    rerender({ text: 'page:\n  layout: landscape' });
    const [first, second] = snapshots();
    expect(second).toBe(first);
  });

  it('builds a new snapshot when the theme changes', () => {
    const { rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: portrait' },
    });
    rerender({ text: 'page:\n  layout: landscape' });
    const captured = snapshots();
    expect(captured.at(-1)).not.toBe(captured[0]);
    expect(captured.at(-1)?.files[THEME_PREVIEW_THEME_PATH]).toContain('landscape');
  });
});

describe('useThemePreview — a broken theme keeps the last good preview', () => {
  it('does not send unparseable text to the renderer', () => {
    // Half of every keystroke sequence leaves YAML momentarily invalid; rendering each one would
    // make the preview show an error for a document being written correctly.
    const { rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: landscape' },
    });
    rerender({ text: 'page:\n  layout: "unterminated' });

    const captured = snapshots();
    expect(captured.at(-1)?.files[THEME_PREVIEW_THEME_PATH]).toBe('page:\n  layout: landscape');
  });

  it('holds the same snapshot object, so no render is even scheduled', () => {
    const { rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: landscape' },
    });
    rerender({ text: 'page:\n  layout: "unterminated' });
    const captured = snapshots();
    expect(captured.at(-1)).toBe(captured[0]);
  });

  it('reports the parse problem alongside the older preview', () => {
    const { result, rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: landscape' },
    });
    expect(result.current.parseProblem).toBeUndefined();

    rerender({ text: 'page:\n  layout: "unterminated' });
    // The preview is stale, not failed — and the author is told which.
    expect(result.current.parseProblem?.message.length).toBeGreaterThan(0);
    expect(result.current.error).toBeUndefined();
  });

  it('resumes rendering once the theme parses again', () => {
    const { result, rerender } = renderHook(({ text }) => useThemePreview(text, true), {
      initialProps: { text: 'page:\n  layout: landscape' },
    });
    rerender({ text: 'page:\n  layout: "unterminated' });
    rerender({ text: 'page:\n  layout: portrait' });

    expect(result.current.parseProblem).toBeUndefined();
    expect(snapshots().at(-1)?.files[THEME_PREVIEW_THEME_PATH]).toContain('portrait');
  });

  it('surfaces the render outcome untouched', () => {
    const pdf = new Blob(['%PDF']);
    mockPreview.mockReturnValue({
      pdf,
      isRendering: true,
      diagnostics: [{ severity: 'warning', message: 'font missing' } as never],
    });
    const { result } = renderHook(() => useThemePreview('page:', true));
    expect(result.current.pdf).toBe(pdf);
    expect(result.current.isRendering).toBe(true);
    // The engine's own diagnostic passes through unmodified. Asserted by CONTENT rather than by
    // counting: this theme inherits no font catalogue, so it legitimately contributes a callout-glyph
    // warning of its own, and a length check would read as a regression every time the hook learns to
    // derive another warning.
    expect(result.current.diagnostics).toContainEqual({ severity: 'warning', message: 'font missing' });
  });
});

/** A stand-in project asset cache reporting the given paths as already fetched. */
function cacheWith(paths: readonly string[]): { cache: ProjectAssetCache; ensureAssets: jest.Mock } {
  const ensureAssets = jest.fn();
  return {
    cache: {
      ensureAssets,
      getAssets: (): SnapshotFile[] =>
        paths.map((path) => ({ path, kind: 'binary' as const, bytes: new Uint8Array([1, 2, 3]) })),
      getAssetBytes: (path: string) =>
        paths.includes(path) ? new Uint8Array([1, 2, 3]) : undefined,
      loadAssets: jest.fn(),
      assetsSettled: () => true,
      assetVersion: 1,
      imageRevisionOf: () => undefined,
      imageRevision: 0,
    },
    ensureAssets,
  };
}

describe('useThemePreview — project fonts', () => {
  const THEME_PATH = 'branding/house.yml';
  const BRAND_FONT = 'branding/fonts/brand.ttf';
  const THEME_TEXT = [
    'font:',
    '  catalog:',
    '    Brand:',
    '      normal: fonts/brand.ttf',
  ].join('\n');

  it('resolves a font reference against the theme’s own directory, not the project root', () => {
    // The load-bearing case. A theme at `branding/house.yml` naming `fonts/brand.ttf` means
    // `branding/fonts/brand.ttf`. Resolved against a root-mounted stand-in it would name
    // `fonts/brand.ttf` — a different file — and the preview would quietly use a built-in face
    // while the export embedded the real one.
    const { cache, ensureAssets } = cacheWith([]);
    renderHook(() => useThemePreview(THEME_TEXT, true, [], undefined, THEME_PATH, cache));
    expect(ensureAssets).toHaveBeenCalledWith([BRAND_FONT]);
  });

  it('applies a theme whose path is rooted at the project, as the file tree gives it', () => {
    // The engine mounts themes under the project folder and falls back to its own theme, silently,
    // when the named one is not there. The leading slash used to put every theme out of its reach.
    const { cache, ensureAssets } = cacheWith([BRAND_FONT]);
    renderHook(() => useThemePreview(THEME_TEXT, true, [], undefined, `/${THEME_PATH}`, cache));
    expect(ensureAssets).toHaveBeenCalledWith([BRAND_FONT]);
    const [snapshot] = snapshots();
    expect(snapshot?.themePath).toBe(THEME_PATH);
    expect(snapshot?.files[THEME_PATH]).toBe(THEME_TEXT);
    expect(snapshot?.fontPaths).toEqual([BRAND_FONT]);
  });

  it('mounts a fetched font as a binary asset the engine can embed', () => {
    const { cache } = cacheWith([BRAND_FONT]);
    renderHook(() => useThemePreview(THEME_TEXT, true, [], undefined, THEME_PATH, cache));
    const [snapshot] = snapshots();
    expect(Object.keys(snapshot?.binaryAssets ?? {})).toEqual([BRAND_FONT]);
    expect(snapshot?.fontPaths).toEqual([BRAND_FONT]);
    // The theme itself is mounted at its real path, which is what makes the reference resolve.
    expect(snapshot?.themePath).toBe(THEME_PATH);
    expect(snapshot?.files[THEME_PATH]).toBe(THEME_TEXT);
  });

  it('warns only about a font the project does not have', () => {
    const { cache } = cacheWith([]);
    const { result } = renderHook(() =>
      useThemePreview(THEME_TEXT, true, [], undefined, THEME_PATH, cache),
    );
    const codes = result.current.diagnostics.map((diagnostic) => diagnostic.resource);
    expect(codes).toEqual([BRAND_FONT]);
    // The old message said the preview never loads project files. It does now, so a warning that
    // still said otherwise would be untrue — and the blanket version trained authors to ignore it.
    expect(result.current.diagnostics[0]?.message).toContain('not in the project at that path');
    expect(result.current.diagnostics[0]?.message).toContain('The PDF cannot be made without it.');
    expect(result.current.diagnostics[0]?.message).toContain('from the folder of the open theme');
  });

  it('says nothing once the font is available', () => {
    const { cache } = cacheWith([BRAND_FONT]);
    const { result } = renderHook(() =>
      useThemePreview(THEME_TEXT, true, [], undefined, THEME_PATH, cache),
    );
    expect(result.current.diagnostics).toEqual([]);
  });

  it('mounts a picture the theme names without listing it as a font', () => {
    const logo = 'branding/logo.png';
    const text = `${THEME_TEXT}\ntitle-page:\n  logo:\n    image: image:logo.png[]\n`;
    const { cache } = cacheWith([BRAND_FONT, logo]);
    renderHook(() => useThemePreview(text, true, [], undefined, THEME_PATH, cache));
    const [snapshot] = snapshots();
    expect(Object.keys(snapshot?.binaryAssets ?? {}).toSorted()).toEqual([BRAND_FONT, logo]);
    expect(snapshot?.fontPaths).toEqual([BRAND_FONT]);
  });

  it('warns about a missing picture as a picture, not as a font', () => {
    const text = 'title-page:\n  logo:\n    image: image:logo.png[]\n';
    const { cache } = cacheWith([]);
    const { result } = renderHook(() => useThemePreview(text, true, [], undefined, THEME_PATH, cache));
    const missing = result.current.diagnostics.find((diagnostic) => diagnostic.resource === 'branding/logo.png');
    expect(missing?.code).toBe('unsupported-image');
    expect(missing?.message).not.toContain('font');
  });

  it('renders without a cache, for a theme opened outside a project', () => {
    renderHook(() => useThemePreview(THEME_TEXT, true));
    const [snapshot] = snapshots();
    expect(snapshot?.fontPaths).toEqual([]);
    expect(snapshot?.themePath).toBe(THEME_PREVIEW_THEME_PATH);
  });
});

/** The project's theme files, as the page holds them. */
function themeFiles(files: Record<string, string>, auxiliaryVersion = 1) {
  return {
    getAuxiliaryFiles: () => files,
    auxiliaryVersion,
    projectPaths: [],
    whenAuxiliaryFilesLoaded: async () => [],
    loadAuxiliaryFile: async () => false,
    readAuxiliaryFile: async () => undefined,
    loadThemeParents: jest.fn(async (_path: string, _text: string): Promise<readonly string[]> => []),
  } satisfies ProjectAuxiliaryTextCache;
}

describe('useThemePreview — themes it extends', () => {
  const THEME_PATH = 'branding/house-theme.yml';
  const TEXT = 'extends: ./colors.yml\nbase:\n  font-size: 11\n';

  function renderSample(files: ProjectAuxiliaryTextCache, text = TEXT, cache?: ProjectAssetCache, isEnabled = true) {
    return renderHook(
      (properties: { files: ProjectAuxiliaryTextCache; text: string }) =>
        useThemePreview(properties.text, isEnabled, [], undefined, THEME_PATH, cache, properties.files),
      { initialProps: { files, text } },
    );
  }

  it('gives the renderer every file the theme extends, and no other file of the project', () => {
    renderSample(
      themeFiles({
        'branding/colors.yml': 'extends: ../common.yml\n',
        'common.yml': 'page:\n  layout: landscape\n',
        'other-theme.yml': 'page: {}\n',
        [THEME_PATH]: 'the stored text',
      }),
    );
    const files = snapshots()[0]?.files ?? {};
    expect(Object.keys(files).toSorted()).toEqual(
      [THEME_PREVIEW_SAMPLE_PATH, THEME_PREVIEW_FIGURE_PATH, THEME_PATH, 'branding/colors.yml', 'common.yml'].toSorted(),
    );
    expect(files[THEME_PATH]).toBe(TEXT);
  });

  it('draws the sample again when a theme it extends changes, and only then', () => {
    const { rerender } = renderSample(themeFiles({ 'branding/colors.yml': 'page: {}\n' }));
    rerender({ files: themeFiles({ 'branding/colors.yml': 'page: {}\n', 'refs.bib': '@book{a}' }, 2), text: TEXT });
    expect(snapshots().at(-1)).toBe(snapshots()[0]);

    rerender({ files: themeFiles({ 'branding/colors.yml': 'page:\n  size: A5\n' }, 3), text: TEXT });
    expect(snapshots().at(-1)?.files['branding/colors.yml']).toBe('page:\n  size: A5\n');
  });

  it('asks for a file the typed text extends, once for as long as nothing changes', () => {
    const files = themeFiles({});
    const { rerender } = renderSample(files);
    rerender({ files, text: `${TEXT}page: {}\n` });
    expect(files.loadThemeParents.mock.calls).toEqual([[THEME_PATH, TEXT]]);
  });

  it('asks again, less and less often, for one that did not arrive, until it does or the theme is closed', async () => {
    jest.useFakeTimers();
    try {
      const files = themeFiles({});
      files.loadThemeParents.mockResolvedValue(['branding/colors.yml']);
      const { rerender, unmount } = renderSample(files);
      await act(() => jest.advanceTimersByTimeAsync(2000));
      expect(files.loadThemeParents).toHaveBeenCalledTimes(2);
      await act(() => jest.advanceTimersByTimeAsync(2000));
      expect(files.loadThemeParents).toHaveBeenCalledTimes(2);
      await act(() => jest.advanceTimersByTimeAsync(2000));
      expect(files.loadThemeParents).toHaveBeenCalledTimes(3);

      const arrived = themeFiles({ 'branding/colors.yml': 'page: {}\n' }, 2);
      rerender({ files: arrived, text: TEXT });
      await act(() => jest.advanceTimersByTimeAsync(300_000));
      expect(files.loadThemeParents).toHaveBeenCalledTimes(3);
      expect(arrived.loadThemeParents).not.toHaveBeenCalled();
      unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks for that list again for a theme that extends no other, as no font can be said to be missing without it', async () => {
    jest.useFakeTimers();
    try {
      const whenAuxiliaryFilesLoaded = jest.fn(async (): Promise<readonly string[] | undefined> => undefined);
      const { unmount } = renderSample({ ...themeFiles({}), projectPaths: undefined, whenAuxiliaryFilesLoaded }, 'page: {}\n');
      await act(() => jest.advanceTimersByTimeAsync(2000));
      expect(whenAuxiliaryFilesLoaded).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks for the list of files again when that could not be read', async () => {
    jest.useFakeTimers();
    try {
      const whenAuxiliaryFilesLoaded = jest.fn(async (): Promise<readonly string[] | undefined> => undefined);
      const files = { ...themeFiles({}), projectPaths: undefined, whenAuxiliaryFilesLoaded };
      const { unmount } = renderSample(files);
      await act(() => jest.advanceTimersByTimeAsync(2000));
      expect(whenAuxiliaryFilesLoaded).toHaveBeenCalledTimes(2);
      unmount();
      await act(() => jest.advanceTimersByTimeAsync(300_000));
      expect(whenAuxiliaryFilesLoaded).toHaveBeenCalledTimes(2);
    } finally {
      jest.useRealTimers();
    }
  });

  it('asks for nothing when everything is there, or while it is not shown', () => {
    const complete = themeFiles({ 'branding/colors.yml': 'page: {}\n' });
    renderSample(complete);
    const hidden = themeFiles({});
    renderSample(hidden, TEXT, undefined, false);
    expect(complete.loadThemeParents).not.toHaveBeenCalled();
    expect(hidden.loadThemeParents).not.toHaveBeenCalled();
  });

  it('fetches the fonts only a parent names, from the folder of the edited theme', () => {
    const { cache, ensureAssets } = cacheWith(['branding/brand.ttf']);
    renderSample(
      themeFiles({ 'fonts/fonts.yml': 'font:\n  catalog:\n    Brand: brand.ttf\n' }),
      'extends: ../fonts/fonts.yml\n',
      cache,
    );
    expect(ensureAssets).toHaveBeenCalledWith(['branding/brand.ttf']);
    expect(snapshots().at(-1)?.fontPaths).toEqual(['branding/brand.ttf']);
  });
});

describe('useThemePreview — fonts of a parent in another folder', () => {
  const PARENT = 'font:\n  catalog:\n    Brand: brand.ttf\n';
  const missing = (own: string, parent = PARENT) => {
    const { cache } = cacheWith(['house.ttf']);
    const { result } = renderHook(() => useThemePreview(`extends: ./themes/parent.yml\n${own}`, true, [], undefined, 'house-theme.yml', cache, themeFiles({ 'themes/parent.yml': parent })));
    return result.current.diagnostics.filter(({ code }) => code === 'font-unavailable').map(({ resource }) => resource);
  };

  it('warns about one that the theme uses', () => {
    expect(missing('')).toEqual(['brand.ttf']);
  });

  it('names the file that a path with a variable comes to', () => {
    const parent = 'dir: fonts\nfont:\n  catalog:\n    Brand: $dir/brand.ttf\n';
    expect(missing('', parent)).toEqual(['fonts/brand.ttf']);
    expect(missing('font:\n  catalog:\n    merge: true\n    Brand: house.ttf\n', parent)).toEqual([]);
  });

  it('says nothing of one that the theme has another file for', () => {
    expect(missing('font:\n  catalog:\n    merge: true\n    Brand: house.ttf\n')).toEqual([]);
  });

  it('says nothing of one that only a comment or an unused name mentions', () => {
    expect(missing('# was: old-brand.ttf\nold: mine.ttf\nfont:\n  catalog:\n    merge: true\n    Brand: house.ttf\n')).toEqual([]);
  });

  it('says nothing of a file that comes with the renderer', () => {
    expect(missing('font:\n  catalog:\n    Brand: notoserif-regular-subset.ttf\n')).toEqual([]);
  });

  it('names every font while a parent cannot be read, and does not say that the PDF stops', () => {
    const { cache } = cacheWith([]);
    const { result } = renderHook(() => useThemePreview('extends: ./broken.yml\nfont:\n  catalog:\n    Brand: brand.ttf\n', true, [], undefined, 'house-theme.yml', cache, themeFiles({ 'broken.yml': 'base: [\nold: other.ttf\n' })));
    const fonts = result.current.diagnostics.filter(({ code }) => code === 'font-unavailable');
    expect(fonts.map(({ resource }) => resource)).toEqual(['brand.ttf', 'other.ttf']);
    expect(fonts[0]?.message).not.toContain('cannot be made');
  });
});

/** What is said of a font of the project that is not in the sample. */
function warningsWhen(isAnswered: boolean, projectPaths: string[] = ['brand.ttf'], font = 'brand.ttf'): string[] {
  const cache = { ...cacheWith([]).cache, assetsSettled: () => isAnswered };
  const files = { ...themeFiles({}), projectPaths };
  const { result } = renderHook(() => useThemePreview('font:\n  catalog:\n    Brand: ' + font + '\n', true, [], undefined, 'house-theme.yml', cache, files));
  return result.current.diagnostics.map(({ message }) => message);
}

describe('useThemePreview — a font that is in the project', () => {
  it('is mentioned when the theme names it with an escape, which the renderer does not read as a space', () => {
    expect(warningsWhen(false, ['My Font.ttf'], 'My%20Font.ttf')).toEqual([expect.stringMatching(/^My%20Font\.ttf is named by this theme but is not in the project at that path/)]);
  });

  it('is not mentioned while it is on its way', () => {
    expect(warningsWhen(false)).toEqual([]);
  });

  it('is said to have failed to load, not to be absent', () => {
    expect(warningsWhen(true)).toEqual(['brand.ttf could not be loaded from the project. The PDF cannot be made without it. Reload the page to try again.']);
  });

  it('is not mentioned until the files of the project are known, whatever came of asking for it', () => {
    const { cache } = cacheWith([]);
    const unknown: ProjectAuxiliaryTextCache = { ...themeFiles({}), projectPaths: undefined };
    const { result, rerender } = renderHook(
      ({ files }: { files: ProjectAuxiliaryTextCache }) =>
        useThemePreview('font:\n  catalog:\n    Brand: brand.ttf\n    Other: ../other.ttf\n', true, [], undefined, 'house-theme.yml', cache, files),
      { initialProps: { files: unknown } },
    );
    expect(result.current.diagnostics).toEqual([]);
    rerender({ files: { ...unknown, projectPaths: ['brand.ttf'] } });
    expect(result.current.diagnostics.map(({ message }) => message)).toEqual([
      expect.stringContaining('../other.ttf is named by this theme but is not in the project'),
      expect.stringContaining('brand.ttf could not be loaded from the project'),
    ]);
  });

  it('is reported when its path leads out of the project, though nobody asks for it', () => {
    expect(warningsWhen(false, [], '../shared/brand.ttf')).toEqual([expect.stringContaining('../shared/brand.ttf is named by this theme but is not in the project')]);
  });
});

/** A theme with everything it extends, found among the given files. */
function chainOf(themeText: string, files: Record<string, string> = {}): ThemeChain {
  return projectThemeChain('house-theme.yml', themeText, files);
}

/** Whether the callout-glyph warning fires for a theme. */
function warns(themeText: string, files?: Record<string, string>): boolean {
  return unavailableCalloutGlyphs(chainOf(themeText, files)).length > 0;
}

/**
 * The expectations below are pinned to a MEASURED rendering, not to a reading of the theme spec.
 * Rendering the sample's callouts through the real engine gives `①②` under `extends: default`, `¬¬`
 * under `extends: base`, and `¬` under a theme with no `extends` key. The engine reports nothing in
 * the failing cases, which is why this warning has to exist at all.
 */
describe('unavailableCalloutGlyphs', () => {
  it('warns for a theme extending base, the documented example’s own opening line', () => {
    expect(warns('extends: base\npage:\n  layout: portrait\n')).toBe(true);
  });

  it('warns for a theme that extends nothing, which inherits no catalogue either', () => {
    expect(warns('base:\n  font-size: 10\n')).toBe(true);
  });

  it('says nothing for a theme extending default', () => {
    expect(warns('extends: default\n')).toBe(false);
  });

  it('reads the list form of extends, and the word that has a theme read again', () => {
    // The renderer takes `!important` off the name before it looks for the theme.
    expect(warns('extends: [base]\n')).toBe(true);
    expect(warns('extends:\n  - base !important\n')).toBe(true);
    expect(warns('extends: [default]\n')).toBe(false);
  });

  it('looks for fonts in every theme it extends', () => {
    expect(warns('extends: ./colors.yml\n', { 'colors.yml': 'extends: base\n' })).toBe(true);
    expect(warns('extends: ./colors.yml\n', { 'colors.yml': 'extends: default\n' })).toBe(false);
    expect(warns('extends: [base, ./fonts.yml]\n', { 'fonts.yml': 'font:\n  catalog:\n    B: b.ttf\n' })).toBe(false);
  });

  it('says nothing when a theme it extends is not there, since the default theme is drawn then', () => {
    expect(warns('extends: ./gone.yml\n')).toBe(false);
  });

  it('stays silent when the theme declares its own font catalogue', () => {
    // It may name a font that HAS the glyphs, and this cannot know without reading the font file.
    // Under-warning is the deliberate choice: a warning on a correct theme teaches authors to
    // ignore the validation, which is the failure `theme-diagnostics.ts` is built around avoiding.
    expect(warns('extends: base\nfont:\n  catalog:\n    Brand:\n      normal: brand.ttf\n')).toBe(
      false,
    );
    expect(warns('extends: base\nfont_catalog:\n  Brand:\n    normal: brand.ttf\n')).toBe(false);
  });

  it('says NOTHING about the content every new theme starts from', () => {
    // The guard that matters most: a warning about callouts that render correctly, on the first thing
    // every author ever sees, is precisely the cry-wolf failure this diagnostic is supposed to avoid.
    expect(warns(themeSeedContent())).toBe(false);
    // What new files were until now: a copy of the renderer's default theme, with fonts but no `extends`.
    expect(warns(DEFAULT_THEME_YAML)).toBe(false);
  });

  it('says nothing about text that does not parse', () => {
    // That is the parse problem's story, and the preview is showing the last good version anyway.
    expect(warns('extends: [base\n')).toBe(false);
    expect(warns('just a scalar')).toBe(false);
  });

  it('explains the consequence, not just the character', () => {
    const [diagnostic] = unavailableCalloutGlyphs(chainOf('extends: base\n'));
    expect(diagnostic?.severity).toBe('warning');
    expect(diagnostic?.code).toBe('missing-glyph');
    // Every callout collapses to the SAME `¬`, so `<1>` and `<2>` cannot be told apart — that is
    // what makes this a defect rather than an odd-looking character.
    expect(diagnostic?.message).toContain('¬');
    expect(diagnostic?.message).toMatch(/told apart|same character/);
  });

  it('does NOT offer the fix that breaks the render', () => {
    // Pointing `conum.font-family` at a font reads as the obvious remedy and is wrong here: a
    // base-extending theme has no catalogue to name a font from, and the engine fails the whole
    // render with `Prawn::Errors::UnknownFont: Noto Serif (normal) is not a known font.` Measured.
    const [diagnostic] = unavailableCalloutGlyphs(chainOf('extends: base\n'));
    expect(diagnostic?.message).not.toMatch(/conum/i);
    expect(diagnostic?.message).toContain('extends: default');
  });

  it('reaches the preview panel’s notices for the theme on screen', () => {
    const { result } = renderHook(() => useThemePreview('extends: base\n', true));
    expect(result.current.diagnostics.map((entry) => entry.code)).toEqual(['missing-glyph']);
  });
});
