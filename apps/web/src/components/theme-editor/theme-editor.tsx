'use client';

/**
 * @file The theme editor: a YAML editor beside a live PDF of the built-in sample document.
 *
 * The pairing is the whole point. A theme setting's effect is not legible from its value — `194F8A`
 * and `10.5` say nothing about the page they produce — so the editor and the rendered result have to
 * be visible together. Before this, checking a theme change meant exporting a real document.
 *
 * What this component deliberately does NOT own:
 *
 *  - **Access control.** It renders read-only when `canEdit` is false and adds no rule of its own.
 *    A member who may not modify the theme still gets the editor and the preview (FR-026).
 *  - **Collaboration.** The Yjs binding is passed straight through to CodeMirror, so a theme file
 *    co-edits on exactly the terms every other project file does — presence, live cursors, merged
 *    concurrent edits (FR-026a). The preview reads the same shared text, so co-editors see the same
 *    rendered result (FR-026b).
 *
 * Both are inherited rather than implemented; the tests assert the inheritance holds.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import { themeSettingFacts, type SettingFact } from '@asciidocollab/shared/theme';
import { PdfPreviewPanel } from '@/components/pdf-preview-panel';
import { useThemeDocument, type ThemeEditorCollab } from '@/components/theme-editor/use-theme-document';
import { ThemeValuePopup } from '@/components/theme-editor/theme-value-popup';
import { useEffectiveTheme } from '@/components/theme-editor/use-effective-theme';
import { useThemePreview } from '@/components/theme-editor/use-theme-preview';
import { ExtensionComparisonToggle } from '@/components/theme-editor/extension-comparison-toggle';
import type { EnabledExtension } from '@/hooks/use-theme-settings';
import { usePdfExtensionBundle } from '@/hooks/use-pdf-extension-bundle';
import type { ProjectAssetCache } from '@/hooks/use-project-asset-cache';
import type { ProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import { EditorChrome } from '@/components/editor/editor-chrome';
import { ConnectionBanner } from '@/components/editor/editor-banners';
import { EditorStatusBar } from '@/components/editor/editor-status-bar';
import type { ConnectionState } from '@/hooks/use-collab-document';
import { useEditorPreferences } from '@/hooks/use-editor-preferences';
import { applyThemeEdit } from '@/lib/theme-editing/apply-theme-edit';

interface ThemeEditorProperties {
  /** The project the theme belongs to; its converter extensions are read by it. */
  projectId?: string;
  /**
   * Collaboration connection state, when the file is a collaborative document whose binding is not
   * currently present (connecting, reconnecting). Its presence means the file is on the collab path
   * EVEN THOUGH `collab` is null, which is what stops this component seeding REST content over a
   * document Yjs owns.
   */
  connectionState?: ConnectionState;
  /** What the banner says while `connectionState` is `refused`. */
  refusalNotice?: React.ReactNode;
  /** True when the file is editable text with no collaborative document at all. */
  collabUnavailable?: boolean;
  /** The theme document's text. On the collab path this seeds the view; Yjs then owns it. */
  content: string;
  /** False when the viewer may not modify this file, or the project is archived. */
  canEdit: boolean;
  /** The theme file's project-relative path, shown so the author knows which file they are editing. */
  path: string;
  /** The collaboration binding, when the file is a collaborative document. */
  collab?: ThemeEditorCollab | null;
  /**
   * The theme settings completion offers, widened by the project's enabled extensions. Defaults to
   * the renderer's built-ins.
   */
  themeSettings?: readonly SettingFact[];
  /**
   * The converter extensions in force for this project, which the preview loads and the comparison
   * control lets the author hold one out of. Empty means the comparison control is absent.
   */
  enabledExtensions?: readonly EnabledExtension[];
  /**
   * The project's binary-asset cache, so fonts the theme names are fetched and embedded in the
   * preview. Shared with the document preview and the export, so a font is fetched once per project.
   * Omitted for a theme opened outside a project, where the preview uses built-in faces.
   */
  readonly assetCache?: ProjectAssetCache;
  /** The project's theme files, so that the sample is drawn with every theme this one extends. */
  readonly themeFiles?: ProjectAuxiliaryTextCache;
  /**
   * Reports the live theme text up, for what else shows or reads it.
   *
   * @param value - The theme document's full text after the edit.
   */
  onChange?: (value: string) => void;
}

/** No extensions enabled. A shared constant so the default prop keeps a stable identity. */
const NO_EXTENSIONS: readonly EnabledExtension[] = [];

/** The shell's inline style, carrying the font size to the stylesheet as a custom property. */
type EditorShellStyle = { '--editor-font-size': string } & React.CSSProperties;

/**
 * The editor shell's CSS custom property, matching the AsciiDoc editor's own `editorStyle`.
 *
 * @param fontSize - The account's editor font size, in pixels.
 * @returns The inline style carrying it to the stylesheet.
 */
function editorShellStyle(fontSize: number): EditorShellStyle {
  return { '--editor-font-size': `${fontSize}px` };
}

/** A YAML theme editor beside a live preview of the built-in sample document. */
export function ThemeEditor({
  content,
  canEdit,
  path,
  projectId,
  collab,
  connectionState,
  refusalNotice,
  collabUnavailable = false,
  themeSettings = themeSettingFacts(),
  enabledExtensions = NO_EXTENSIONS,
  assetCache,
  themeFiles,
  onChange,
}: ThemeEditorProperties): React.JSX.Element {
  // The SAME account-synced preferences the AsciiDoc editor reads. A theme is edited in the same
  // sitting as the documents it styles, so an author who set their font size once should not find it
  // reset — and should not have to discover a second, parallel set of editor settings.
  const {
    fontSize,
    theme: editorTheme,
    softWrap: preferredSoftWrap,
    minimapEnabled: preferredMinimap,
    setFontSize,
    setTheme,
    setSoftWrap,
    setMinimapEnabled,
  } = useEditorPreferences();

  const [openValue, setOpenValue] = useState<string>();
  const { container, view, text, cursor, isLive } = useThemeDocument({
    content,
    canEdit,
    collab,
    connectionState,
    themeSettings,
    softWrap: preferredSoftWrap,
    minimapEnabled: preferredMinimap,
    onChange,
    // A second press on the same button closes it.
    onOpenValue: (settingKey) => setOpenValue((open) => (open === settingKey ? undefined : settingKey)),
  });
  const effective = useEffectiveTheme({ text, path, projectId, themeFiles, facts: themeSettings, isNeeded: openValue !== undefined });

  // Which extension is held OUT of the preview, for comparison. Preview-only: nothing here writes to
  // the project's selection, so what the project renders is unaffected (FR-031b1).
  const [withheldExtensionId, setWithheldExtensionId] = useState<string | null>(null);

  // The load list for the preview: everything enabled, minus the one held out. Derived rather than
  // stored, so a change to the project's selection cannot leave a stale list behind.
  const previewExtensionIds = useMemo(
    () =>
      enabledExtensions
        .filter((extension) => extension.id !== withheldExtensionId)
        .map((extension) => extension.id),
    [enabledExtensions, withheldExtensionId],
  );

  // The Ruby the preview loads for those ids. Fetched here rather than passed down, so the editor's
  // "with"/"without" comparison and the code it compares are derived from the same list.
  // The preview needs no readiness gate: it re-renders when the sources arrive, so a first render
  // without them corrects itself. Only a one-shot export has to wait (see the export button).
  const { bundle: extensionBundle } = usePdfExtensionBundle(projectId ?? '', previewExtensionIds);

  const preview = useThemePreview(text, true, previewExtensionIds, extensionBundle, path, assetCache, themeFiles);

  return (
    // The same shell the AsciiDoc editor uses: the font-size CSS variable and the `data-theme`
    // attribute its stylesheet keys off, so a theme file honours the author's editor theme and font
    // size exactly as their documents do.
    <div
      className="asciidoc-editor flex h-full min-h-0 flex-col"
      style={editorShellStyle(fontSize)}
      data-theme={editorTheme}
    >
      {/*
        The split is the OUTERMOST element, exactly as in the document editor: the toolbar and status
        bar belong to the editor column, not to the window. Spanning them across both columns put the
        settings control above the preview, which reads as page chrome rather than as this editor's,
        and left the preview with two stacked headers.
      */}
      <PanelGroup direction="horizontal" className="flex-1 overflow-hidden">
        <Panel
          id="theme-source"
          order={1}
          defaultSize={50}
          minSize={20}
          className="flex flex-col overflow-hidden"
        >
          <div className="flex h-full min-h-0 flex-col">
            {/*
              The shared chrome. `isAsciiDoc={false}` drops the AsciiDoc formatting and table
              toolbars, which would do nothing to YAML, while keeping the editor-settings control and
              the collaboration presence bar — so the settings an author reaches for (font size,
              editor theme, soft wrap, minimap) are in the same place here as everywhere else.
            */}
            <EditorChrome
              view={view}
              isAsciiDoc={false}
              canEdit={canEdit}
              fontSize={fontSize}
              theme={editorTheme}
              softWrap={preferredSoftWrap}
              minimapEnabled={preferredMinimap}
              setFontSize={setFontSize}
              setTheme={setTheme}
              setSoftWrap={setSoftWrap}
              setMinimapEnabled={setMinimapEnabled}
              awareness={collab?.awareness}
              trailing={
                // The comparison control rides in the toolbar beside the path rather than in a bar
                // of its own, which is one fewer line of chrome in a panel that exists to show the
                // rendered sample. The path yields space first (`truncate`, `min-w-0`): it is
                // reference information and carries a `title`, while the control has to stay usable.
                <span className="flex min-w-0 flex-1 items-center justify-end gap-3">
                  <ExtensionComparisonToggle
                    extensions={enabledExtensions}
                    withheldId={withheldExtensionId}
                    onWithhold={setWithheldExtensionId}
                  />
                  <span className="min-w-0 truncate text-xs text-muted-foreground" title={path}>
                    <code>{path}</code>
                    {!canEdit && <span className="ml-2">Read-only</span>}
                  </span>
                </span>
              }
            />

            <ConnectionBanner
              connectionState={connectionState}
              refusalNotice={refusalNotice}
              collabUnavailable={collabUnavailable}
            />

            {preview.error !== undefined && (
              <div role="alert" className="border-b px-3 py-2 text-sm text-destructive bg-destructive/10">
                The sample could not be rendered with this theme: {preview.error.message}
              </div>
            )}

            {preview.parseProblem !== undefined && (
              <div
                role="status"
                className="flex items-start gap-2 border-b px-3 py-2 text-sm border-[hsl(var(--warning-border))] bg-[hsl(var(--warning-bg))] text-[hsl(var(--warning))]"
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  The preview below is the last version that could be read.{' '}
                  {preview.parseProblem.line === undefined
                    ? preview.parseProblem.message
                    : `Line ${preview.parseProblem.line}: ${preview.parseProblem.message}`}
                </span>
              </div>
            )}

            <div
              ref={container}
              data-testid="theme-editor-source"
              className="min-h-0 flex-1 overflow-auto"
            />
            {view !== null && openValue !== undefined && effective !== undefined && (
              <ThemeValuePopup
                key={openValue}
                view={view}
                settingKey={openValue}
                effective={effective}
                facts={themeSettings}
                canEdit={canEdit}
                onEdit={(edit, adjustment) =>
                  applyThemeEdit(view, edit, { isLive, adjustment, facts: themeSettings, settings: effective.settings, families: effective.theme.families })
                }
                onClose={() => setOpenValue(undefined)}
              />
            )}

            {/*
              The same status bar the document editor carries. Save state is the part that matters
              here: this editor previously showed no indication of whether a theme had been written,
              which is precisely the condition under which losing an edit goes unnoticed.
            */}
            <EditorStatusBar
              line={cursor.line}
              col={cursor.col}
              totalLines={cursor.totalLines}
              document={collab?.doc}
            />
          </div>
        </Panel>

        <PanelResizeHandle className="group relative z-10 -mx-[3px] flex w-[7px] shrink-0 cursor-col-resize items-stretch justify-center outline-none">
          <span className="w-px bg-border transition-colors group-hover:bg-primary/60 group-data-[resize-handle-state=drag]:bg-primary" />
        </PanelResizeHandle>

        <Panel
          id="theme-preview"
          order={2}
          defaultSize={50}
          minSize={20}
          className="overflow-hidden"
          data-testid="theme-preview-panel"
        >
          <PdfPreviewPanel
            pdf={preview.pdf ?? null}
            isRendering={preview.isRendering}
            diagnostics={preview.diagnostics}
            // The panel defaults to a rounded, bordered card for standalone use. Inside a resize
            // split that border doubles up with the drag handle's own edge and the rounding leaves a
            // gap at the corners — so the document editor cancels both, and this must match it or
            // the two previews sit differently in the same window.
            className="h-full rounded-none border-0"
          />
        </Panel>
      </PanelGroup>
    </div>
  );
}
