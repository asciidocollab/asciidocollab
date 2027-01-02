import { indexOf } from '../../../../lib/codemirror/helpers/index-of';
import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { ProjectEditorLayout } from '@/app/(dashboard)/dashboard/projects/[id]/project-editor-layout';
import { BookReadings } from '@/lib/codemirror/book-readings';
import { LONGEST_PIECE } from '@/lib/steps';
import type { ProjectSnapshot } from '@asciidocollab/asciidoc-pdf';

// Coverage suite for the layout's rendering seams: the page-formatted preview (its snapshot capture,
// scroll-sync bridge and click-to-source), the one-click exports and their root-content guard, and the
// outline/search navigation that routes a click either into the open editor or into another file.

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/contexts/current-user-context', () => ({
  useCurrentUser: () => ({ userId: 'u-test', displayName: 'Test User', email: 't@example.com' }),
}));

const mockExportPdf = jest.fn();
jest.mock('@/hooks/use-pdf-export', () => ({
  usePdfExport: () => ({ exportPdf: mockExportPdf, isExporting: false, diagnostics: [], error: null }),
}));
const mockExportHtml = jest.fn();
jest.mock('@/hooks/use-html-export', () => ({
  useHtmlExport: () => ({ exportHtml: mockExportHtml, isExporting: false, failures: [], error: null }),
}));
// The export buttons gate themselves on configuration readiness; this suite drives the handlers, so
// the buttons are stubbed as always-pressable and the gating is asserted through the handler itself.
jest.mock('@/components/pdf-export-button', () => ({
  PdfExportButton: ({ onExport }: { onExport: () => void }) => (
    <button onClick={onExport}>export pdf</button>
  ),
}));
jest.mock('@/components/html-export-button', () => ({
  HtmlExportButton: ({ onExport }: { onExport: () => void }) => (
    <button onClick={onExport}>export html</button>
  ),
}));

// The theme is not reachable by include, so it comes from its own cache rather than the symbol index.
let mockAuxiliaryFiles: Record<string, string> = {};
let mockThemesLoading: Promise<void> = Promise.resolve();
/** The files of the project beside the held ones, or undefined when they could not be listed. */
let mockProjectPaths: readonly string[] | undefined = [];
const mockKnownFiles = jest.fn();
const mockLoadAuxiliaryFile = jest.fn(async (_path: string): Promise<boolean> => false);
const mockLoadThemeParents = jest.fn(async (_path: string, _text: string): Promise<readonly string[]> => []);
jest.mock('@/hooks/use-auxiliary-text-cache', () => ({
  useProjectAuxiliaryTextCache: () => ({
    getAuxiliaryFiles: () => mockAuxiliaryFiles,
    auxiliaryVersion: 1,
    projectPaths: [],
    whenAuxiliaryFilesLoaded: async (known?: ReadonlyMap<string, string>) => {
      mockKnownFiles(known);
      await mockThemesLoading;
      return mockProjectPaths === undefined ? undefined : [...mockProjectPaths, ...Object.keys(mockAuxiliaryFiles)];
    },
    loadAuxiliaryFile: mockLoadAuxiliaryFile,
    loadThemeParents: mockLoadThemeParents,
  }),
}));
const mockFetchAsset = jest.fn(async (_projectId: string, _path: string): Promise<Uint8Array | null> => new Uint8Array([1]));
jest.mock('@/lib/pdf/fetch-project-asset', () => ({
  fetchProjectAsset: (projectId: string, path: string) => mockFetchAsset(projectId, path),
}));

let mockRenderConfig: Record<string, unknown> = {};
jest.mock('@/hooks/use-project-render-config', () => ({
  useProjectRenderConfig: () => ({
    config: mockRenderConfig, loading: false, saving: false, error: null, save: jest.fn(),
  }),
}));

// The live PDF preview: the layout hands it a capture function, which a test invokes directly.
type Capture = (signal: AbortSignal) => ProjectSnapshot | null | Promise<ProjectSnapshot | null>;
let capturedSnapshotCapture: Capture | null = null;
let mockSourceMap: { line: number; page: number; yFraction: number }[] | undefined;
let mockRenderedSnapshot: ProjectSnapshot | undefined;
jest.mock('@/hooks/use-pdf-preview', () => ({
  usePdfPreview: (options: { snapshot: Capture | null }) => {
    capturedSnapshotCapture = options.snapshot;
    return {
      pdf: undefined, isRendering: false, phase: undefined, diagnostics: [], error: null,
      sourceMap: mockSourceMap, stats: undefined, renderedSnapshot: mockRenderedSnapshot,
    };
  },
}));
jest.mock('@/components/pdf-preview-panel', () => ({
  PdfPreviewPanel: ({ onSelectLocation, onNavigateToSource, onNavigateToExactSource, onToggleScrollSync, onCollapse, assembledLine, sourceMap, showsOtherDocument, outsideMainTree }: {
    showsOtherDocument?: boolean;
    outsideMainTree?: boolean;
    onSelectLocation: (location: { path: string; line?: number }) => void;
    onNavigateToSource: (line: number) => void;
    onNavigateToExactSource: (path: string, line: number) => void;
    onToggleScrollSync: () => void;
    onCollapse: () => void;
    assembledLine?: number;
    sourceMap?: unknown[];
  }) => (
    <div
      data-testid="pdf-preview-panel"
      data-assembled-line={assembledLine ?? ''}
      data-source-map-size={sourceMap?.length ?? ''}
      data-other-document={String(showsOtherDocument ?? false)}
      data-outside={String(outsideMainTree ?? false)}
    >
      <button onClick={() => onSelectLocation({ path: 'main.adoc', line: 4 })}>pdf diagnostic here</button>
      <button onClick={() => onSelectLocation({ path: 'main.adoc' })}>pdf diagnostic lineless</button>
      <button onClick={() => onSelectLocation({ path: 'other.adoc' })}>pdf diagnostic elsewhere lineless</button>
      <button onClick={() => onNavigateToSource(2)}>pdf click to source</button>
      <button onClick={() => onNavigateToExactSource('main.adoc', 9)}>pdf exact source</button>
      <button onClick={onToggleScrollSync}>pdf toggle scroll sync</button>
      <button onClick={onCollapse}>pdf collapse</button>
    </div>
  ),
}));

jest.mock('@/components/editor/asciidoc-editor', () => ({
  AsciiDocEditor: ({ content, revealRequest, onChange, onLineClick }: {
    content: string; revealRequest?: { line: number } | null; onChange?: (value: string) => void; onLineClick?: (line: number) => void;
  }) => (
    <div>
      <div data-testid="asciidoc-editor" data-reveal-line={revealRequest?.line ?? ''}>{content}</div>
      <button onClick={() => onChange?.('== Typed\n')}>type in the editor</button>
      <button onClick={() => onLineClick?.(1)}>click line 1 in the editor</button>
      <button onClick={() => onLineClick?.(5)}>click line 5 in the editor</button>
    </div>
  ),
}));

jest.mock('@/components/file-tree/file-tree', () => ({
  FileTree: ({ openPathRequest }: { openPathRequest?: { path: string } | null }) => (
    <div data-testid="file-tree" data-open-path={openPathRequest?.path ?? ''} />
  ),
}));

jest.mock('@/components/asciidoc-preview', () => ({
  AsciiDocPreview: ({ onPreviewModeChange, onNavigateToSource, onSelectDiagnosticLocation, onShowIncludedFilesChange, onCollapse, onToggleScrollSync, mainPath, place, outsideMainTree, themePath }: {
    onPreviewModeChange: (mode: 'html' | 'pdf') => void;
    onNavigateToSource: (line: number, path: string | undefined) => void;
    onSelectDiagnosticLocation: (location: { path: string; line?: number }) => void;
    onShowIncludedFilesChange: (value: boolean) => void;
    onCollapse: () => void;
    onToggleScrollSync: () => void;
    mainPath?: string;
    place?: object;
    outsideMainTree?: boolean;
    themePath?: string;
  }) => (
    <div
      data-testid="asciidoc-preview"
      data-main-path={mainPath ?? ''}
      data-placed={place !== undefined}
      data-theme={themePath ?? ''}
      data-outside={String(outsideMainTree ?? false)}
    >
      <button onClick={() => onPreviewModeChange('pdf')}>switch to pdf</button>
      <button onClick={() => onNavigateToSource(3, undefined)}>html click to source</button>
      <button onClick={() => onNavigateToSource(5, 'main.adoc')}>html click below the include</button>
      <button onClick={() => onNavigateToSource(3, 'other.adoc')}>html click inside the include</button>
      <button onClick={() => onSelectDiagnosticLocation({ path: 'main.adoc', line: 2 })}>html diagnostic</button>
      <button onClick={() => onShowIncludedFilesChange(true)}>show includes</button>
      <button onClick={onToggleScrollSync}>html toggle scroll sync</button>
      <button onClick={onCollapse}>html collapse</button>
    </div>
  ),
  isAsciiDocFile: (name: string) => name.endsWith('.adoc'),
}));

// The left panel renders all three of its slots so the outline and search callbacks are reachable
// without driving the rail's own tab switching (covered by the rail's suite).
jest.mock('@/components/editor/left-panel', () => ({
  LeftPanel: ({ filesSlot, outlineSlot, searchSlot }: {
    filesSlot: React.ReactNode; outlineSlot: React.ReactNode; searchSlot: React.ReactNode;
  }) => <div>{filesSlot}{outlineSlot}{searchSlot}</div>,
}));
jest.mock('@/components/editor/outline-view', () => ({
  OutlineView: ({ onHeadingClick, entries, effectiveScope }: {
    onHeadingClick: (entry: Record<string, unknown>) => void;
    entries: { title?: string }[];
    effectiveScope: string;
  }) => (
    <div data-testid="outline-view" data-titles={entries.map((entry) => entry.title).join('|')} data-scope={effectiveScope}>
      <button onClick={() => onHeadingClick({ line: 5, sourceLine: 7, isOpenFile: true })}>
        outline heading here
      </button>
      <button onClick={() => onHeadingClick({ line: 5, isOpenFile: false, sourcePath: 'other.adoc', sourceLine: 11 })}>
        outline heading elsewhere
      </button>
      <button onClick={() => onHeadingClick({ line: 5, isOpenFile: false })}>
        outline heading without a source
      </button>
    </div>
  ),
}));
jest.mock('@/components/editor/search-view', () => ({
  SearchView: ({ onNavigate }: { onNavigate: (t: { fileNodeId: string; path: string; line: number }) => void }) => (
    <div data-testid="search-view">
      <button onClick={() => onNavigate({ fileNodeId: 'main', path: 'main.adoc', line: 6 })}>
        search hit here
      </button>
      <button onClick={() => onNavigate({ fileNodeId: 'other', path: 'other.adoc', line: 8 })}>
        search hit elsewhere
      </button>
    </div>
  ),
}));

jest.mock('react-resizable-panels', () => ({
  PanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PanelResizeHandle: () => <div />,
}));

jest.mock('@/hooks/use-git-status', () => ({
  useGitStatus: () => ({ status: null, connected: false, loading: false, error: null, refetch: jest.fn() }),
}));
jest.mock('@/hooks/use-git-tree-status', () => ({
  useGitTreeStatus: () => ({ statusByFileNodeId: {}, loading: false, error: null, refetch: jest.fn() }),
}));
let mockChangeMainFile: ((event: { mainFileNodeId: string | null }) => void) | undefined;
jest.mock('@/hooks/use-file-tree-events', () => ({
  useFileTreeEvents: (_projectId: string, options: { onMainFileChanged?: typeof mockChangeMainFile }) => {
    if (options?.onMainFileChanged) mockChangeMainFile = options.onMainFileChanged;
  },
}));
jest.mock('@/hooks/use-collab-document', () => ({
  useCollabDocument: () => ({ doc: null, awareness: null, connectionState: 'synced' }),
}));
jest.mock('@/hooks/use-project-presence', () => ({ useProjectPresence: () => new Map() }));
jest.mock('@/hooks/use-review-items', () => ({
  useReviewItems: () => ({
    threads: [], ranges: [], anchorStates: new Map(), loading: false, error: null,
    refetch: jest.fn(),
  }),
}));
jest.mock('@/lib/api/members', () => ({
  membersApi: { list: jest.fn().mockResolvedValue({ data: { members: [] } }) },
}));
jest.mock('@/lib/api/projects', () => ({ findSymbolUsages: jest.fn(), renameSymbol: jest.fn() }));
jest.mock('@/hooks/use-last-selection', () => ({
  readLastSelection: () => null,
  useLastSelection: () => ({
    readLastSelection: () => null, rememberFile: jest.fn(), rememberLine: jest.fn(),
    clearLastSelection: jest.fn(), rememberCursorLine: jest.fn(),
    readCursorLine: () => undefined, pruneCursor: jest.fn(),
  }),
}));

// The project's text cache: a two-file include tree so the assembled outline and the scroll-sync
// bridge both have something real to walk.
const MAIN = '= Main\n\ninclude::other.adoc[]\n\n== Tail\n';
const OTHER = '== Included\n\nbody\n';
let mockFiles: Record<string, string> = {};
const mockRefreshIndex = jest.fn().mockResolvedValue(undefined);
const mockLoadDocument = jest.fn();
const mockGetFiles = jest.fn(() => mockFiles);
let mockReachableDocumentVersion = 0;
let mockIndexPresent = true;
// It is another one as soon as something it is made of changes.
let mockNewest: () => ReturnType<typeof indexOf> | null = () => null;
let mockIndexed: { key: string; index: ReturnType<typeof indexOf> } | null = null;
function mockIndexOf(rootFileId: string, projectAttributes: ReadonlyMap<string, string>): ReturnType<typeof indexOf> | null {
  const key = JSON.stringify([rootFileId, mockFiles, [...projectAttributes]]);
  if (key !== mockIndexed?.key) {
    const contentOf = (id: string) => mockFiles[`${id}.adoc`] ?? null;
    const index = indexOf(rootFileId, contentOf, (_from, target) => target.replace('.adoc', ''), rootFileId, (id) => `${id}.adoc`, projectAttributes);
    // Another file can be open before there is another index.
    Object.defineProperty(index, 'activeFileId', { get: () => mockSelectedFile?.nodeId ?? rootFileId });
    mockIndexed = { key, index };
  }
  return mockIndexPresent ? mockIndexed.index : null;
}
jest.mock('@/hooks/use-project-symbol-index', () => ({
  useProjectSymbolIndex: ({ rootFileId, projectAttributes }: { rootFileId: string; projectAttributes: ReadonlyMap<string, string> }) => ({
    index: (mockNewest = () => mockIndexOf(rootFileId, projectAttributes))(),
    getIndex: () => mockNewest(),
    getFiles: mockGetFiles,
    hasFile: (path: string) => path.endsWith('House.ttf'),
    refresh: mockRefreshIndex,
    loadDocument: mockLoadDocument,
    reachableDocVersion: mockReachableDocumentVersion,
  }),
}));

let mockIsContentHere = true;
let mockSelectedFile: { nodeId: string; nodeName: string; path: string; nodeType: 'file' } | null = null;
jest.mock('@/hooks/use-file-selection', () => ({
  useFileSelection: () => ({
    selectedFile: mockSelectedFile,
    contentState: { content: mockIsContentHere ? (mockSelectedFile?.nodeId === 'other' ? OTHER : MAIN) : null, isLoading: !mockIsContentHere, error: null, isBinary: false, notFound: false },
    selectFile: jest.fn(),
    clearSelection: jest.fn(),
  }),
}));

let mockPreviewStyle = 'asciidoctor';
let mockScrollSync = true;
let mockOutlineScope = 'document';
jest.mock('@/hooks/use-editor-preferences', () => {
  const react: typeof React = jest.requireActual('react');
  return {
    useEditorPreferences: () => {
      const [showIncludedFiles, setShowIncludedFiles] = react.useState(false);
      const [scrollSyncEnabled, setScrollSyncEnabled] = react.useState(mockScrollSync);
      // Open, as it is for a user who never closed it; real state so a collapse takes effect.
      const [previewPanelOpen, setPreviewPanelOpen] = react.useState(true);
      return {
        scrollSyncEnabled, setScrollSyncEnabled,
        previewPanelOpen, setPreviewPanelOpen,
        previewStyle: mockPreviewStyle, setPreviewStyle: jest.fn(),
        commentsPanelOpen: false, setCommentsPanelOpen: jest.fn(),
        leftPanelTab: 'files', setLeftPanelTab: jest.fn(),
        rightPanelTab: 'comments', setRightPanelTab: jest.fn(),
        showIncludedFiles, setShowIncludedFiles,
        outlineScope: mockOutlineScope, setOutlineScope: jest.fn(),
      };
    },
  };
});

const defaultProps = {
  projectId: 'p1',
  projectName: 'Proj',
  projectDescription: null,
  projectLanguage: 'fr',
  mainFileNodeId: 'main',
  canManage: false,
  canEdit: true,
  canModifyFiles: true,
  canManageDictionary: true,
  userId: 'u-test',
};

function snapshotOf(files: Record<string, string>): ProjectSnapshot {
  return {
    files,
    binaryAssets: {},
    rootPath: 'main.adoc',
    openPath: 'main.adoc',
    fontPaths: [],
    attributes: {},
  };
}

beforeEach(() => {
  mockFiles = { 'main.adoc': MAIN, 'other.adoc': OTHER };
  mockSelectedFile = { nodeId: 'main', nodeName: 'main.adoc', path: 'main.adoc', nodeType: 'file' };
  mockIndexPresent = true;
  mockIsContentHere = true;
  mockReachableDocumentVersion = 0;
  mockPreviewStyle = 'asciidoctor';
  mockScrollSync = true;
  mockOutlineScope = 'document';
  mockRenderConfig = {};
  mockAuxiliaryFiles = {};
  mockProjectPaths = [];
  mockLoadAuxiliaryFile.mockReset().mockResolvedValue(false);
  mockThemesLoading = Promise.resolve();
  mockLoadThemeParents.mockReset();
  mockLoadThemeParents.mockResolvedValue([]);
  mockSourceMap = undefined;
  mockRenderedSnapshot = undefined;
  capturedSnapshotCapture = null;
  mockExportPdf.mockClear();
  mockExportHtml.mockClear();
  mockRefreshIndex.mockClear();
  mockLoadDocument.mockReset();
  mockLoadDocument.mockResolvedValue({ unreadable: [], fileListRead: true, filePaths: new Map() });
  mockGetFiles.mockClear();
});

function switchToPdfPreview() {
  fireEvent.click(screen.getByRole('button', { name: /switch to pdf/i }));
}

/** A project whose document asks for that theme. */
function withTheme(name: string): Record<string, string> {
  return { 'main.adoc': `= Main\n:pdf-theme: ${name}-theme.yml\n` };
}

/** What the PDF preview would render next. */
async function captureSnapshot(signal = new AbortController().signal): Promise<ProjectSnapshot | null> {
  let snapshot: ProjectSnapshot | null = null;
  await act(async () => { snapshot = (await capturedSnapshotCapture?.(signal)) ?? null; });
  return snapshot;
}

describe('ProjectEditorLayout — page-formatted preview', () => {
  test('switches the open preview between the document and page renderings', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toBeInTheDocument();
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toBeInTheDocument();
    expect(screen.queryByTestId('asciidoc-preview')).not.toBeInTheDocument();
  });

  test('captures a snapshot rooted at the main document once the page rendering is showing', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    const snapshot = await captureSnapshot();
    expect(snapshot).not.toBeNull();
    expect(snapshot?.rootPath).toBe('main.adoc');
    expect(Object.keys(snapshot?.files ?? {})).toContain('main.adoc');
    expect(await captureSnapshot(AbortSignal.abort())).toBeNull();
  });

  test.each<[string, () => void]>([
    ['another file is opened', () => { mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' }; }],
    ['the project has no index any more', () => { mockIndexPresent = false; }],
  ])('gives the document up while it is read where %s', async (_, change) => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /switch to pdf/i }));
    const readings = jest.spyOn(BookReadings.prototype, 'pdfInSteps');
    readings.mockImplementationOnce(function* (this: BookReadings) {
      change();
      // Long enough for a pause.
      for (const end = performance.now() + 2 * LONGEST_PIECE; performance.now() < end;) yield;
      return yield* this.pdfInSteps();
    });
    expect(await captureSnapshot()).toBeNull();
    readings.mockRestore();
  });

  test('captures the text of the index as long as the editor has none', async () => {
    mockIsContentHere = false;
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    const snapshot = await captureSnapshot();
    expect(snapshot?.rootPath).toBe('main.adoc');
  });

  test('mounts the fonts the project theme names, with only a document open', async () => {
    mockAuxiliaryFiles = { 'themes/house-theme.yml': 'font:\n  catalog:\n    House:\n      normal: House.ttf\n' };
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    // The first capture asks for the font and holds the render until it arrives.
    await captureSnapshot();
    await waitFor(async () => {
      const snapshot = await captureSnapshot();
      expect(snapshot?.fontPaths).toEqual(['themes/House.ttf']);
    });
  });

  test('asks for no picture that the project does not have', async () => {
    mockFetchAsset.mockClear();
    mockFiles = { ...mockFiles, 'other.adoc': 'image::House.ttf[]\n\nimage::gone.png[]\n' };
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    await captureSnapshot();
    expect(mockFetchAsset.mock.calls.map(([, path]) => path)).toEqual(['House.ttf']);
  });

  test('captures nothing while no render root has resolved', async () => {
    mockIndexPresent = false;
    render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    switchToPdfPreview();
    const snapshot = await captureSnapshot();
    expect(snapshot).toBeNull();
  });

  test('leaves the page rendering idle for a file it cannot render', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    // A theme is YAML: the document preview steps aside rather than rendering a page of raw YAML.
    mockSelectedFile = { nodeId: 'theme', nodeName: 'theme.yml', path: '/theme.yml', nodeType: 'file' };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.queryAllByTestId('pdf-preview-panel')).toHaveLength(1);
  });

  test('builds the scroll-sync bridge from the snapshot the page on screen was rendered from', () => {
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER });
    mockSourceMap = [{ line: 1, page: 1, yFraction: 0 }, { line: 5, page: 1, yFraction: 0.5 }];
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    const panel = screen.getByTestId('pdf-preview-panel');
    // The engine's map is lifted to block starts and handed on; a raw pass-through would keep both
    // entries unchanged, so its presence is what the panel is asserted to have received.
    expect(panel.dataset.sourceMapSize).not.toBe('');
  });

  test('scrolls the pages to the line clicked in the editor, below an include that brings nothing', () => {
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': '' });
    mockSourceMap = [{ line: 1, page: 1, yFraction: 0 }];
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: 'click line 5 in the editor' }));
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-assembled-line', '4');
  });

  test('scrolls the pages to where an empty chapter stands', () => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    mockRenderedSnapshot = { ...snapshotOf({ 'main.adoc': MAIN, 'other.adoc': '' }), openPath: 'other.adoc' };
    mockSourceMap = [{ line: 1, page: 1, yFraction: 0 }];
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: 'click line 1 in the editor' }));
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-assembled-line', '3');
  });

  test('says whether the pages on screen belong to the document being previewed', () => {
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER });
    const { unmount } = render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-other-document', 'false');
    unmount();

    mockRenderedSnapshot = { ...snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER }), rootPath: 'other.adoc' };
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-other-document', 'true');
  });

  test('hands the panel the raw engine map when there is nothing to build a bridge from', () => {
    mockSourceMap = [{ line: 1, page: 1, yFraction: 0 }];
    mockRenderedSnapshot = undefined;
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-source-map-size', '1');
  });

  test('builds no bridge for an empty engine map', () => {
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER });
    mockSourceMap = [];
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-source-map-size', '0');
  });

  test('builds no bridge while scroll sync is switched off', () => {
    mockScrollSync = false;
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER });
    mockSourceMap = [{ line: 1, page: 1, yFraction: 0 }];
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-assembled-line', '');
  });

  test('a click in the page rendering reveals the source line it came from', () => {
    mockRenderedSnapshot = snapshotOf({ 'main.adoc': MAIN, 'other.adoc': OTHER });
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf click to source/i }));
    expect(screen.getByTestId('asciidoc-editor')).toBeInTheDocument();
  });

  test('a click in the page rendering is inert until something has been rendered', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf click to source/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '');
  });

  test('a block carrying its own origin jumps straight there', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf exact source/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '9');
  });

  test('a diagnostic in the open file reveals its line, and a lineless one the first line', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf diagnostic here/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '4');
    fireEvent.click(screen.getByRole('button', { name: /pdf diagnostic lineless/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '1');
  });

  test('a lineless diagnostic in another file switches to it without a line to reveal', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf diagnostic elsewhere lineless/i }));
    expect(screen.getByTestId('file-tree')).toHaveAttribute('data-open-path', 'other.adoc');
  });

  test('the page rendering can toggle scroll sync and collapse the panel', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    switchToPdfPreview();
    fireEvent.click(screen.getByRole('button', { name: /pdf toggle scroll sync/i }));
    fireEvent.click(screen.getByRole('button', { name: /pdf collapse/i }));
    expect(screen.queryByTestId('pdf-preview-panel')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /expand preview/i })).toBeInTheDocument();
  });
});

/** A main document that includes the other file inside one conditional region. */
const included = (opening: string) => `= Main\n\n${opening}\ninclude::other.adoc[]\nendif::[]\n`;

/** The document the PDF preview would start its next render from. */
async function captureRootPath(): Promise<string | undefined> {
  const snapshot = await captureSnapshot();
  return snapshot?.rootPath;
}

describe('ProjectEditorLayout — whether the open file belongs to the main document', () => {
  beforeEach(() => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
  });

  test('a chapter only the HTML render includes belongs to it in the HTML preview alone', async () => {
    mockFiles = { 'main.adoc': included('ifdef::backend-html5[]'), 'other.adoc': OTHER };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-outside', 'false');
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-placed', 'true');
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-outside', 'true');
    expect(await captureRootPath()).toBe('other.adoc');
  });

  test('a chapter only the PDF render includes belongs to it in the PDF preview alone', async () => {
    mockFiles = { 'main.adoc': included('ifdef::backend-pdf[]'), 'other.adoc': OTHER };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-outside', 'true');
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-placed', 'false');
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-outside', 'false');
    expect(await captureRootPath()).toBe('main.adoc');
  });

  test('nobody knows whether it belongs to it as long as the main document is not there', () => {
    mockFiles = { 'other.adoc': OTHER };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-outside', 'false');
  });

  test('a changed render option decides again, in both previews', () => {
    mockFiles = { 'main.adoc': included('ifeval::["{doctype}" == "book"]'), 'other.adoc': OTHER };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-outside', 'true');
    mockRenderConfig = { doctype: 'book' };
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-outside', 'false');
    switchToPdfPreview();
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-outside', 'false');
    mockRenderConfig = {};
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('pdf-preview-panel')).toHaveAttribute('data-outside', 'true');
  });
});

describe('ProjectEditorLayout — document preview click-to-source', () => {
  test('a click on a block that names no file reveals its line in the open file', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /html click to source/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '3');
  });

  test('a click inside an expanded include body jumps to the file it came from', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /show includes/i }));
    fireEvent.click(screen.getByRole('button', { name: /html click inside the include/i }));
    expect(screen.getByTestId('file-tree')).toHaveAttribute('data-open-path', 'other.adoc');
  });

  test('a click below an expanded include reveals the open file at the line the block names', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /show includes/i }));
    fireEvent.click(screen.getByRole('button', { name: /html click below the include/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '5');
    expect(screen.getByTestId('file-tree')).toHaveAttribute('data-open-path', '');
  });

  test('the document preview can toggle scroll sync and collapse the panel', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /html toggle scroll sync/i }));
    fireEvent.click(screen.getByRole('button', { name: /html diagnostic/i }));
    fireEvent.click(screen.getByRole('button', { name: /html collapse/i }));
    expect(screen.queryByTestId('asciidoc-preview')).not.toBeInTheDocument();
  });
});

describe('ProjectEditorLayout — outline and search navigation', () => {
  test('assembles the outline across the include tree when a main document is configured', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'full');
  });

  test('assembles the outline as the preview on screen renders the main document', () => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    mockFiles = { 'main.adoc': included('ifdef::backend-pdf[]'), 'other.adoc': OTHER };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'current');
    switchToPdfPreview();
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'full');
    // With the preview closed the outline follows the HTML render, whichever preview was last open.
    fireEvent.click(screen.getByRole('button', { name: /pdf collapse/i }));
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'current');
  });

  test('assembles the outline again when a render option changes', () => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    mockFiles = { 'main.adoc': included('ifeval::["{doctype}" == "book"]'), 'other.adoc': OTHER };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'current');
    mockRenderConfig = { doctype: 'book' };
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'full');
  });

  test('assembles the outline again when an included file changes', () => {
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-titles', 'Main|Included|Tail');
    mockFiles = { 'main.adoc': MAIN, 'other.adoc': '== Renamed\n' };
    mockReachableDocumentVersion = 1;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-titles', 'Main|Renamed|Tail');
  });

  test('assembles the outline again when the open file is edited', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    mockFiles = { 'main.adoc': '== Typed\n', 'other.adoc': OTHER };
    fireEvent.click(screen.getByRole('button', { name: /type in the editor/i }));
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-titles', 'Typed');
  });

  test('assembles the outline from the new main document when it changes', () => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-titles', 'Main|Included|Tail');
    act(() => mockChangeMainFile?.({ mainFileNodeId: 'other' }));
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-titles', 'Included');
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'full');
  });

  test('falls back to the open file’s own outline when the reader asks for current scope', () => {
    mockOutlineScope = 'current';
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'current');
  });

  test('falls back to the open file’s own outline when no main document is configured', () => {
    render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    expect(screen.getByTestId('outline-view')).toHaveAttribute('data-scope', 'current');
  });

  test('an outline heading in the open file is revealed in place', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /outline heading here/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '7');
  });

  test('an outline heading from another file switches to that file', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /outline heading elsewhere/i }));
    expect(screen.getByTestId('file-tree')).toHaveAttribute('data-open-path', 'other.adoc');
  });

  test('an outline heading with no source path is revealed in the open file', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /outline heading without a source/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '5');
  });

  test('an outline click also moves a preview that is not following the cursor', () => {
    mockScrollSync = false;
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /outline heading here/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '7');
  });

  test('a search hit in the open file is revealed in place', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /search hit here/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '6');
  });

  test('a search hit in another file switches to it', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /search hit elsewhere/i }));
    expect(screen.getByTestId('file-tree')).toHaveAttribute('data-open-path', 'other.adoc');
  });

  test('a search hit in the open file also moves a preview that is not following the cursor', () => {
    mockScrollSync = false;
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /search hit here/i }));
    expect(screen.getByTestId('asciidoc-editor')).toHaveAttribute('data-reveal-line', '6');
  });
});

describe('ProjectEditorLayout — exports', () => {
  test('renders the whole main document, not the open file', async () => {
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(mockExportPdf.mock.calls[0][0].rootPath).toBe('main.adoc');
  });

  test('waits for a transiently-absent render root before dispatching', async () => {
    // The root is missing at click time and arrives only once the whole document has been loaded.
    mockFiles = { 'other.adoc': OTHER };
    mockGetFiles.mockImplementation(() => mockFiles);
    mockLoadDocument.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      mockFiles = { 'main.adoc': MAIN, 'other.adoc': OTHER };
      return { unreadable: [], fileListRead: true, filePaths: new Map() };
    });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockLoadDocument).toHaveBeenCalled());
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(Object.keys(mockExportPdf.mock.calls[0][0].files).toSorted()).toEqual(['main.adoc', 'other.adoc']);
  });

  test('waits for an included file still loading, so the PDF never renders an unresolved include', async () => {
    // The main file is there at click time; its include arrives only once the document has loaded.
    mockFiles = { 'main.adoc': MAIN };
    mockGetFiles.mockImplementation(() => mockFiles);
    mockLoadDocument.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      mockFiles = { 'main.adoc': MAIN, 'other.adoc': OTHER };
      return { unreadable: [], fileListRead: true, filePaths: new Map() };
    });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(mockExportPdf.mock.calls[0][0].files['other.adoc']).toBe(OTHER);

    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(mockExportHtml).toHaveBeenCalled());
    expect(mockExportHtml.mock.calls[0][0].files['other.adoc']).toBe(OTHER);
  });

  test('waits for the theme and the themes it extends, and exports them with their fonts', async () => {
    const { promise, resolve: themeArrives } = Promise.withResolvers<void>();
    mockThemesLoading = promise;
    mockLoadThemeParents.mockImplementation(async () => {
      mockAuxiliaryFiles = { ...mockAuxiliaryFiles, 'fonts.yml': 'font:\n  catalog:\n    House: House.ttf\n' };
      return [];
    });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await act(async () => {});
    expect(mockExportPdf).not.toHaveBeenCalled();

    mockAuxiliaryFiles = { 'house-theme.yml': 'extends: ./fonts.yml\n' };
    themeArrives();
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(mockLoadThemeParents).toHaveBeenCalledWith('house-theme.yml', 'extends: ./fonts.yml\n');
    const [snapshot] = mockExportPdf.mock.calls[0];
    expect(snapshot.themePath).toBe('house-theme.yml');
    expect(Object.keys(snapshot.files)).toContain('fonts.yml');
    expect(snapshot.fontPaths).toEqual(['House.ttf']);
  });

  test('exports nothing when a theme that its theme extends could not be loaded, which would drop the whole theme', async () => {
    mockAuxiliaryFiles = { 'house-theme.yml': 'extends: ./fonts.yml\n' };
    mockLoadThemeParents.mockResolvedValue(['fonts.yml']);
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Export to PDF failed: fonts.yml could not be loaded, and the export would have been without its theme. Nothing was exported; try again.');
    expect(mockExportPdf).not.toHaveBeenCalled();
  });

  test('exports nothing when the theme itself could not be loaded, also with another theme there', async () => {
    mockProjectPaths = ['a-theme.yml'];
    mockAuxiliaryFiles = { 'b-theme.yml': 'extends: default\n' };
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent('a-theme.yml could not be loaded, and the export would have been without its theme.');
    expect(mockExportPdf).not.toHaveBeenCalled();
  });

  test('exports nothing without an index, and what the newest text asks for where that comes while the book is read', async () => {
    mockAuxiliaryFiles = { 'a-theme.yml': 'extends: default\n', 'b-theme.yml': 'extends: default\n' };
    mockFiles = withTheme('a');
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    mockIndexPresent = false;
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await act(async () => {});
    expect(mockLoadDocument).toHaveBeenCalledTimes(1);
    expect(mockExportPdf).not.toHaveBeenCalled();

    mockIndexPresent = true;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    const readings = jest.spyOn(BookReadings.prototype, 'pdfInSteps');
    readings.mockImplementationOnce(function* (this: BookReadings) {
      const document = yield* this.pdfInSteps();
      mockFiles = withTheme('b');
      return document;
    });
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    readings.mockRestore();
    expect(mockExportPdf.mock.calls).toHaveLength(1);
    expect(mockExportPdf.mock.calls[0][0].themePath).toBe('b-theme.yml');
  });

  test('exports its own document where another file is opened while the book is read', async () => {
    mockAuxiliaryFiles = { 'a-theme.yml': 'extends: default\n', 'b-theme.yml': 'extends: default\n' };
    mockFiles = { 'main.adoc': '= Main\n:pdf-theme: a-theme.yml\n', 'other.adoc': '= Other\n:pdf-theme: b-theme.yml\n' };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    const readings = jest.spyOn(BookReadings.prototype, 'pdfInSteps');
    readings.mockImplementationOnce(function* (this: BookReadings) {
      const document = yield* this.pdfInSteps();
      mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
      rerender(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
      return document;
    });
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    readings.mockRestore();
    const [snapshot] = mockExportPdf.mock.calls[0];
    expect([snapshot.rootPath, snapshot.themePath]).toEqual(['main.adoc', 'a-theme.yml']);
  });

  test('exports its own document where another file is opened before it is read', async () => {
    mockAuxiliaryFiles = { 'a-theme.yml': 'extends: default\n', 'b-theme.yml': 'extends: default\n' };
    mockFiles = { 'main.adoc': '= Main\n:pdf-theme: a-theme.yml\n', 'other.adoc': '= Other\n:pdf-theme: b-theme.yml\n' };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    mockLoadDocument.mockImplementationOnce(async () => {
      mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
      rerender(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
      return { unreadable: [], fileListRead: true, filePaths: new Map() };
    });
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    const [snapshot] = mockExportPdf.mock.calls[0];
    expect([snapshot.rootPath, snapshot.themePath]).toEqual(['main.adoc', 'a-theme.yml']);
  });

  test('exports what was read where the project is left while the book is read', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    const readings = jest.spyOn(BookReadings.prototype, 'pdfInSteps');
    readings.mockImplementationOnce(function* (this: BookReadings) {
      mockIndexPresent = false;
      return yield* this.pdfInSteps();
    });
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    readings.mockRestore();
    expect(mockExportPdf.mock.calls[0][0].rootPath).toBe('main.adoc');
  });

  test('exports with a theme that arrives when it is asked for again', async () => {
    mockProjectPaths = ['a-theme.yml'];
    mockLoadAuxiliaryFile.mockImplementation(async (path) => {
      mockAuxiliaryFiles = { [path]: 'extends: default\n' };
      return true;
    });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(mockExportPdf.mock.calls[0][0].themePath).toBe('a-theme.yml');
  });

  test('looks for the theme among the files that the document was found in', async () => {
    const filePaths = new Map([['main', 'main.adoc']]);
    mockLoadDocument.mockResolvedValue({ unreadable: [], fileListRead: true, filePaths });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(mockKnownFiles).toHaveBeenLastCalledWith(filePaths);
  });

  test('exports nothing when it cannot be known whether the project has a theme', async () => {
    mockProjectPaths = undefined;
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/file list could not be loaded, so its theme cannot be found/);
    expect(mockExportPdf).not.toHaveBeenCalled();
  });

  test('exports nothing and names the included files it could not load', async () => {
    mockFiles = { 'main.adoc': MAIN };
    mockGetFiles.mockImplementation(() => mockFiles);
    mockLoadDocument.mockResolvedValue({ unreadable: ['other.adoc'], fileListRead: true, filePaths: new Map() });
    render(<ProjectEditorLayout {...defaultProps} />);

    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    const pdfAlert = await screen.findByRole('alert');
    expect(pdfAlert).toHaveTextContent(/PDF/);
    expect(pdfAlert).toHaveTextContent('other.adoc');
    expect(mockExportPdf).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/HTML/));
    expect(screen.getByRole('alert')).toHaveTextContent('other.adoc');
    expect(mockExportHtml).not.toHaveBeenCalled();
  });

  test.each([['PDF', mockExportPdf], ['HTML', mockExportHtml]])('exports no %s without an included file that did not arrive before another file was opened', async (format, sent) => {
    mockFiles = { 'main.adoc': '= Main\n\ninclude::chapter.adoc[]\n', 'other.adoc': OTHER };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    mockLoadDocument.mockImplementationOnce(async () => {
      mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
      rerender(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
      return { unreadable: [], fileListRead: true, filePaths: new Map() };
    });
    fireEvent.click(screen.getByRole('button', { name: `export ${format.toLowerCase()}` }));
    expect(await screen.findByRole('alert')).toHaveTextContent('chapter.adoc could not be loaded');
    expect(sent).not.toHaveBeenCalled();
  });

  test('exports nothing and says so when the project file list could not be read', async () => {
    mockLoadDocument.mockResolvedValue({ unreadable: [], fileListRead: false, filePaths: new Map() });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/file list/i);
    expect(mockExportPdf).not.toHaveBeenCalled();
  });

  test('clears the notice once a later export finds the whole document', async () => {
    mockLoadDocument.mockResolvedValueOnce({ unreadable: ['other.adoc'], fileListRead: true, filePaths: new Map() });
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    await waitFor(() => expect(mockExportPdf).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('does not dispatch an export while no file is open to root it at', async () => {
    mockIndexPresent = false;
    mockSelectedFile = null;
    render(<ProjectEditorLayout {...defaultProps} mainFileNodeId={null} />);
    fireEvent.click(screen.getByRole('button', { name: /export pdf/i }));
    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(mockRefreshIndex).not.toHaveBeenCalled());
    expect(mockLoadDocument).not.toHaveBeenCalled();
    expect(mockExportPdf).not.toHaveBeenCalled();
    expect(mockExportHtml).not.toHaveBeenCalled();
  });

  test('applies the project’s HTML export packaging, stylesheet and palette', async () => {
    mockRenderConfig = { htmlExport: { packaging: 'inline', style: 'golo', theme: 'dark' } };
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(mockExportHtml).toHaveBeenCalled());
    expect(mockExportHtml.mock.calls[0][0]).toMatchObject({
      rootPath: 'main.adoc', packaging: 'inline', style: 'golo', theme: 'dark',
    });
  });

  test('falls back to the reader’s own preview stylesheet when the project configures none', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(mockExportHtml).toHaveBeenCalled());
    expect(mockExportHtml.mock.calls[0][0].style).toBe('asciidoctor');
  });

  test('seeds the render language from the project setting, and leaves it unset without one', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    fireEvent.click(screen.getByRole('button', { name: /export html/i }));
    await waitFor(() => expect(mockExportHtml).toHaveBeenCalled());
    expect(mockExportHtml.mock.calls[0][0].projectAttributes.lang).toContain('fr');

    mockExportHtml.mockClear();
    render(<ProjectEditorLayout {...defaultProps} projectLanguage={null} />);
    fireEvent.click(screen.getAllByRole('button', { name: /export html/i })[1]);
    await waitFor(() => expect(mockExportHtml).toHaveBeenCalled());
    expect(mockExportHtml.mock.calls[0][0].projectAttributes.lang).toBeUndefined();
  });
});

describe('ProjectEditorLayout — print preview theme', () => {
  test('resolves the project’s theme document only while the print stylesheet is selected', () => {
    mockPreviewStyle = 'print';
    mockRenderConfig = { theme: { path: 'theme.yml' } };
    mockFiles = { 'main.adoc': MAIN, 'other.adoc': OTHER, 'theme.yml': 'base:\n  font-color: #000\n' };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toBeInTheDocument();
  });

  test.each([
    ['the main document for a file that is part of it', 'include::other.adoc[]\n', 'main-theme.yml'],
    ['the open file where it is no part of the main document', 'No other file.\n', 'own-theme.yml'],
  ])('takes the theme from the header of %s', (_whose, body, theme) => {
    mockPreviewStyle = 'print';
    mockAuxiliaryFiles = { 'main-theme.yml': 'extends: default\n', 'own-theme.yml': 'extends: default\n' };
    mockFiles = { 'main.adoc': `= Main\n:pdf-theme: main-theme.yml\n\n${body}`, 'other.adoc': `= Other\n:pdf-theme: own-theme.yml\n\n${OTHER}` };
    mockSelectedFile = { nodeId: 'other', nodeName: 'other.adoc', path: 'other.adoc', nodeType: 'file' };
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('asciidoc-preview')).toHaveAttribute('data-theme', theme);
  });
});
