import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ProjectEditorLayout } from '@/app/(dashboard)/dashboard/projects/[id]/project-editor-layout';
import type { ConnectionState, EndedProject, SessionRefusal, UseCollabDocumentOptions } from '@/hooks/use-collab-document';
import { ApiError } from '@/lib/api/transport';
import type { ProjectEnd } from '@/lib/collab/session-end';
import type { GitOperationStatusDto } from '@asciidocollab/shared';

// the offline read-only fallback and mid-session role
// demotion are derived in the layout (research D6, EditorMode). These tests
// drive the collaboration mode by controlling useCollabDocument + the file
// selection, and assert the props the editor receives.

let mockConnectionState: ConnectionState = 'synced';
let mockRefusal: SessionRefusal | null = null;
/** What the collaboration server said the user may do, when it let them in. */
let mockReadOnly = false;
/** The project whose end ended the editing session. */
let mockEndedProject: EndedProject | null = null;
let mockHasSynced = true;
let mockRetrySignal: string | null | undefined;
const mockMembersChangedHandlers = new Set<() => void>();
/** Loads the page's own data again. */
const mockRefresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mockRefresh }) }));
const mockContentChangedHandlers = new Set<(event: { fileNodeId: string }) => void>();

const mockGit: { operation: GitOperationStatusDto | null; openConflicts: jest.Mock } = {
  operation: null,
  openConflicts: jest.fn(),
};

jest.mock('@/contexts/current-user-context', () => ({
  useCurrentUser: () => ({ userId: 'u-test', displayName: 'Test User', email: 't@example.com', avatarKey: null }),
}));

// Stub the PDF export hook: its worker factory uses `import.meta.url`, which is unloadable under the
// commonjs jest transform, so the real module can never be imported here (mocked by design).
jest.mock('@/hooks/use-pdf-export', () => ({
  usePdfExport: () => ({ exportPdf: jest.fn(), isExporting: false, diagnostics: [] }),
}));
jest.mock('@/hooks/use-html-export', () => ({
  useHtmlExport: () => ({ exportHtml: jest.fn(), isExporting: false, failures: [] }),
}));
jest.mock('@/hooks/use-project-render-config', () => ({
  useProjectRenderConfig: () => ({ config: {}, loading: false, saving: false, error: null, save: jest.fn() }),
}));

// Stub the live PDF preview hook AND its panel: both pull in the PDF worker/pdf.js, whose
// `import.meta.url` is unloadable under the commonjs jest transform, so the real modules can never
// be imported here (mocked by design).
jest.mock('@/hooks/use-pdf-preview', () => ({
  usePdfPreview: () => ({ pdf: undefined, isRendering: false, diagnostics: [] }),
}));
jest.mock('@/components/pdf-preview-panel', () => ({
  PdfPreviewPanel: () => <div data-testid="pdf-preview-panel-mock" />,
}));

// The text of a file that has no shared document; null for one that has.
let mockPlainText: string | null = null;
const mockSelectFile = jest.fn();
jest.mock('@/hooks/use-file-selection', () => ({
  useFileSelection: () => ({
    selectedFile: { nodeId: 'n1', nodeName: 'doc.adoc', nodeType: 'file', path: '/doc.adoc' },
    contentState: {
      content: mockPlainText, isLoading: false, error: null, isBinary: false, notFound: false,
      collab: mockPlainText === null ? { yjsStateId: 'y1', role: 'editor' } : null,
    },
    selectFile: mockSelectFile,
    clearSelection: jest.fn(),
  }),
}));

jest.mock('@/hooks/use-collab-document', () => ({
  useCollabDocument: ({ retrySignal }: UseCollabDocumentOptions) => {
    mockRetrySignal = retrySignal;
    return {
      doc: {}, awareness: {}, connectionState: mockConnectionState, refusal: mockRefusal, hasSynced: mockHasSynced,
      endedProject: mockEndedProject, readOnly: mockReadOnly,
    };
  },
}));
jest.mock('@/app/(dashboard)/dashboard/projects/[id]/use-project-git', () => {
  const actual: typeof import('@/app/(dashboard)/dashboard/projects/[id]/use-project-git') =
    jest.requireActual('@/app/(dashboard)/dashboard/projects/[id]/use-project-git');
  return {
    useProjectGit: (options: Parameters<typeof actual.useProjectGit>[0]) => ({
      ...actual.useProjectGit(options),
      activeGitOperation: mockGit.operation,
      setConflictPanelOpen: mockGit.openConflicts,
    }),
  };
});
jest.mock('@/hooks/use-file-tree-events', () => ({
  useFileTreeEvents: (
    _projectId: string,
    handlers: { onContentChanged?: (event: { fileNodeId: string }) => void; onMembersChanged?: () => void },
  ) => {
    if (handlers.onMembersChanged) mockMembersChangedHandlers.add(handlers.onMembersChanged);
    if (handlers.onContentChanged) mockContentChangedHandlers.add(handlers.onContentChanged);
  },
}));

let mockPresence: { enabled: boolean; cursorLine?: number | null; onProjectEnd?: (end: ProjectEnd) => void } = { enabled: false };
jest.mock('@/hooks/use-project-presence', () => ({
  useProjectPresence: (options: typeof mockPresence) => {
    mockPresence = options;
    return new Map();
  },
}));

let mockUnsent: 'waiting' | null = null;
jest.mock('@/hooks/use-unsent-text', () => ({ useUnsentState: (doc: unknown) => (doc ? mockUnsent : null) }));

const mockGetCollabInfo = jest.fn();
jest.mock('@/lib/api/collab', () => ({ getCollabDocumentInfo: (...a: unknown[]) => mockGetCollabInfo(...a) }));

const mockGetDocumentContent = jest.fn();
jest.mock('@/lib/api/file-content', () => ({
  getDocumentContent: (...a: unknown[]) => mockGetDocumentContent(...a),
  API_BASE_URL: 'http://localhost:4000',
}));

jest.mock('@/hooks/use-editor-preferences', () => ({
  useEditorPreferences: () => ({
    scrollSyncEnabled: false, setScrollSyncEnabled: jest.fn(),
    commentsPanelOpen: false, setCommentsPanelOpen: jest.fn(),
  }),
}));

// Review wiring (feature 038): stub the review hook + members API so a bare mock Y.Doc never
// reaches the real anchor resolution during these collab-focused layout tests.
// The marks on text agents changed have their own suite; the shared document here is a stub.
jest.mock('@/hooks/use-agent-changes', () => ({ useAgentChanges: () => [] }));
jest.mock('@/hooks/use-review-items', () => ({
  useReviewItems: () => ({
    threads: [], ranges: [], anchorStates: new Map(),
    loading: false, error: null, refetch: jest.fn(),

  }),
}));
jest.mock('@/lib/api/members', () => ({
  membersApi: { list: jest.fn(async () => ({ data: { members: mockMembers } })) },
}));
let mockMembers: { userId: string; role: string }[] = [];
/** Who is signed in to the browser. */
const mockMe = jest.fn();
jest.mock('@/lib/api/auth', () => ({ authApi: { me: () => mockMe() } }));

jest.mock('@/hooks/use-last-selection', () => ({
  readLastSelection: () => null,
  useLastSelection: () => ({
    readLastSelection: () => null,
    rememberFile: jest.fn(),
    rememberLine: jest.fn(),
    rememberCursorLine: jest.fn(),
    clearLastSelection: jest.fn(),
  }),
}));

jest.mock('@/components/file-tree/file-tree', () => ({ FileTree: () => <div data-testid="file-tree" /> }));
jest.mock('@/components/asciidoc-preview', () => ({
  AsciiDocPreview: () => <div data-testid="preview" />,
  isAsciiDocFile: (name: string) => name.endsWith('.adoc'),
}));
jest.mock('@/components/image-preview', () => ({ ImagePreview: () => <div /> }));
jest.mock('react-resizable-panels', () => ({
  PanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PanelResizeHandle: () => <div />,
}));

let mockMoveCursorTo: ((line: number) => void) | undefined;

// Capture the props the editor receives.
jest.mock('@/components/editor/asciidoc-editor', () => ({
  AsciiDocEditor: ({ content, canEdit, collab, connectionState, refusalNotice, onCursorLineChange }: {
    content: string; onCursorLineChange?: (line: number) => void; canEdit: boolean; collab?: { role: string } | null; connectionState?: string;
    refusalNotice?: React.ReactNode;
  }) => {
    mockMoveCursorTo = onCursorLineChange;
    return (
    <div
      data-testid="editor"
      data-can-edit={String(canEdit)}
      data-collab-role={collab?.role ?? 'none'}
      data-connection={connectionState ?? 'none'}
      data-has-notice={String(refusalNotice !== null)}
    >
      {refusalNotice}
      {content}
    </div>
    );
  },
}));

const defaultProps = {
  projectId: 'p1',
  projectName: 'Proj',
  projectDescription: null,
  projectLanguage: null,
  mainFileNodeId: null,
  canManage: false,
  canEdit: true,
  canModifyFiles: true,
  canManageDictionary: true,
  userId: 'u-test',
};

beforeEach(() => {
  mockConnectionState = 'synced';
  mockRefusal = null;
  mockReadOnly = false;
  mockEndedProject = null;
  mockRefresh.mockReset();
  mockMembers = [{ userId: 'u-test', role: 'editor' }];
  mockMe.mockReset().mockResolvedValue({ userId: 'u-test' });
  mockMembersChangedHandlers.clear();
  mockHasSynced = true;
  mockUnsent = null;
  mockContentChangedHandlers.clear();
  mockGit.operation = null;
  mockGit.openConflicts.mockReset();
  mockGetCollabInfo.mockReset();
  mockGetDocumentContent.mockReset();
  // The cross-file symbol index fetches reachable file content (including the open file, which the
  // assembled outline keeps cached); default to a resolved value so it never reads `.then` of
  // undefined. Individual tests override this when they assert on the fetched content.
  mockGetDocumentContent.mockResolvedValue('');
});

describe('ProjectEditorLayout — offline read-only fallback', () => {
  test('when offline, the editor is read-only, seeded from GET /content, with the offline state', async () => {
    mockConnectionState = 'offline';
    mockHasSynced = false;
    mockGetDocumentContent.mockResolvedValue('= Offline Content');

    render(<ProjectEditorLayout {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByTestId('editor')).toHaveTextContent('= Offline Content');
    });
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-can-edit', 'false');
    expect(editor).toHaveAttribute('data-connection', 'offline');
    // The (empty) Yjs binding is dropped offline so the editor renders the REST content.
    expect(editor).toHaveAttribute('data-collab-role', 'none');
    expect(mockGetDocumentContent).toHaveBeenCalledWith('p1', 'n1');
  });
});

describe('ProjectEditorLayout — a file with no shared document', () => {
  afterEach(() => {
    mockPlainText = null;
  });

  test('shows its text read-only, since nothing would save an edit', () => {
    mockPlainText = '= Plain';
    render(<ProjectEditorLayout {...defaultProps} />);
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveTextContent('= Plain');
    expect(editor).toHaveAttribute('data-can-edit', 'false');
  });
});

describe('ProjectEditorLayout — observer role (integration)', () => {
  test('an observer gets a read-only collab editor', () => {
    mockReadOnly = true;
    mockConnectionState = 'synced';

    render(<ProjectEditorLayout {...defaultProps} />);

    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-collab-role', 'observer');
    expect(editor).toHaveAttribute('data-connection', 'synced');
  });
});

const editor = () => screen.getByTestId('editor');

/** Tells the page that a member changed, and waits until it has looked. */
async function announceMembersChanged(): Promise<void> {
  await act(async () => { for (const announce of mockMembersChangedHandlers) announce(); });
  expect(mockMe).toHaveBeenCalled();
}

describe('ProjectEditorLayout — a role that changes while the file is open', () => {
  test('an editor who became a viewer reads on, from the moment their session is back', async () => {
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    expect(editor()).toHaveAttribute('data-collab-role', 'editor');
    expect(mockRefresh).not.toHaveBeenCalled();

    mockConnectionState = 'refused';
    mockRefusal = 'access-changed';
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(editor()).toHaveAttribute('data-can-edit', 'false');
    expect(editor()).toHaveTextContent(/being checked/);

    mockConnectionState = 'synced';
    mockRefusal = null;
    mockReadOnly = true;
    mockMembers = [{ userId: 'u-test', role: 'viewer' }];
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(editor()).toHaveAttribute('data-collab-role', 'observer');
    // The buttons of the page follow once it has loaded the role.
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  test('a viewer who became an editor writes once the page has loaded the role, without a reload', async () => {
    mockReadOnly = true;
    const viewer = { ...defaultProps, canEdit: false, canModifyFiles: false, canManageDictionary: false };
    const { rerender } = render(<ProjectEditorLayout {...viewer} />);
    expect(editor()).toHaveAttribute('data-can-edit', 'false');
    expect(mockRefresh).not.toHaveBeenCalled();

    mockReadOnly = false;
    rerender(<ProjectEditorLayout {...viewer} />);
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(editor()).toHaveAttribute('data-can-edit', 'true');
    expect(editor()).toHaveAttribute('data-collab-role', 'editor');
    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  test('a session that is not there yet says nothing about the role', () => {
    mockConnectionState = 'connecting';
    render(<ProjectEditorLayout {...defaultProps} canEdit={false} canModifyFiles={false} />);
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test.each(['owner', 'viewer'])('the page loads its data again when a member changed and its person is %s by now', async (role) => {
    render(<ProjectEditorLayout {...defaultProps} />);
    mockMembers = [{ userId: 'u-test', role }];
    await announceMembersChanged();
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  });

  test.each([
    ['the role is the same', () => {}],
    ['its person is no member any more', () => { mockMembers = []; }],
    ['the browser is signed in as somebody else', () => { mockMe.mockResolvedValue({ userId: 'u-other' }); }],
    ['the browser is signed out', () => { mockMe.mockRejectedValue(new ApiError(401, 'UNAUTHORIZED', 'No')); }],
  ])('the page stays as it is when a member changed and %s', async (_what, arrange) => {
    render(<ProjectEditorLayout {...defaultProps} />);
    mockMembers = [{ userId: 'u-test', role: 'editor' }];
    arrange();
    await announceMembersChanged();
    expect(mockRefresh).not.toHaveBeenCalled();
  });

  test('an owner whose role is the same is asked about, and not loaded again', async () => {
    mockMembers = [{ userId: 'u-test', role: 'owner' }];
    render(<ProjectEditorLayout {...defaultProps} canManage />);
    await announceMembersChanged();
    expect(mockRefresh).not.toHaveBeenCalled();
  });
});

describe('ProjectEditorLayout — a person who is no member of the project any more', () => {
  test('is told once, keeps the text to copy it, and can do nothing else with it', () => {
    mockConnectionState = 'refused';
    mockRefusal = 'no-access';
    mockEndedProject = { projectId: 'p1', end: 'no-access' };
    render(<ProjectEditorLayout {...defaultProps} />);
    const strip = within(screen.getByTestId('collab-banner-refused'));
    expect(strip.getByText(/no longer have access to this project/)).toBeInTheDocument();
    expect(strip.getByRole('button', { name: 'Copy text' })).toBeInTheDocument();
    expect(strip.getByRole('link', { name: 'Back to projects' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByTestId('editor')).toHaveAttribute('data-can-edit', 'false');
    expect(screen.getByTestId('editor')).toHaveAttribute('data-has-notice', 'false');
    expect(mockPresence.enabled).toBe(false);
  });

  test('is told with no file open too', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    act(() => { mockPresence.onProjectEnd?.('no-access'); });
    expect(screen.getByText(/no longer have access to this project/)).toBeInTheDocument();
    expect(mockPresence.enabled).toBe(false);
  });
});

function operation(overrides: Partial<GitOperationStatusDto>): GitOperationStatusDto {
  return { id: 'op-1', kind: 'PULL', state: 'RUNNING', progress: 0, errorCode: null, driftSummary: null, ...overrides };
}

describe('ProjectEditorLayout — a file whose editing session is turned away', () => {
  beforeEach(() => {
    mockConnectionState = 'refused';
    mockRefusal = 'git-operation';
    mockHasSynced = false;
    mockGetDocumentContent.mockResolvedValue('= Saved Content');
    mockGetCollabInfo.mockResolvedValue(null);
  });

  test('shows the text the project holds, read-only, and why', async () => {
    mockGit.operation = operation({});
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    const editor = await screen.findByTestId('editor');
    expect(editor).toHaveTextContent('= Saved Content');
    expect(editor).toHaveAttribute('data-can-edit', 'false');
    expect(editor).toHaveAttribute('data-collab-role', 'none');
    expect(editor).toHaveTextContent(/A pull is running/);
  });

  test('offers the conflicts to somebody who may resolve them', async () => {
    mockGit.operation = operation({ kind: 'BRANCH_SWITCH', state: 'AWAITING_CONFLICT' });
    render(<ProjectEditorLayout {...defaultProps} />);
    const editor = await screen.findByTestId('editor');
    expect(editor).toHaveTextContent(/branch switch is waiting for a decision/);
    fireEvent.click(within(editor).getByRole('button', { name: 'Open conflicts' }));
    expect(mockGit.openConflicts).toHaveBeenCalledWith(true);
  });

  test('does not offer the conflicts to a viewer', async () => {
    mockGit.operation = operation({ state: 'AWAITING_CONFLICT' });
    render(<ProjectEditorLayout {...defaultProps} canEdit={false} />);
    const editor = await screen.findByTestId('editor');
    expect(within(editor).queryByRole('button', { name: 'Open conflicts' })).not.toBeInTheDocument();
  });

  test('becomes the normal editor when the session is accepted', async () => {
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    await screen.findByTestId('editor');
    mockConnectionState = 'synced';
    mockRefusal = null;
    mockHasSynced = true;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-can-edit', 'true');
    expect(editor).toHaveAttribute('data-collab-role', 'editor');
    expect(editor).not.toHaveTextContent(/read-only/);
  });

  test('keeps the document of a session that had synced, but read-only', () => {
    mockHasSynced = true;
    render(<ProjectEditorLayout {...defaultProps} />);
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-collab-role', 'editor');
    expect(editor).toHaveAttribute('data-can-edit', 'false');
    expect(editor).not.toHaveTextContent(/keep this page open/);
  });

  test('says that typing is not saved yet, only when there is some', () => {
    mockHasSynced = true;
    mockUnsent = 'waiting';
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('editor')).toHaveTextContent(/keep this page open/);
  });

  test('asks for the session again when the git operation moves on', () => {
    mockGit.operation = operation({});
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    const whileRunning = mockRetrySignal;
    mockGit.operation = null;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(whileRunning).toBeTruthy();
    expect(mockRetrySignal).not.toBe(whileRunning);
  });

  test('follows what others save to the file meanwhile', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    await screen.findByTestId('editor');
    mockGetDocumentContent.mockResolvedValue('= Saved Later');
    act(() => { for (const announce of mockContentChangedHandlers) announce({ fileNodeId: 'n1' }); });
    await waitFor(() => expect(screen.getByTestId('editor')).toHaveTextContent('= Saved Later'));
  });

  test('shows an error, never an empty editor, while the text cannot be read, and reads it again by itself', async () => {
    jest.useFakeTimers();
    try {
      mockGetDocumentContent.mockRejectedValue(new Error('network'));
      render(<ProjectEditorLayout {...defaultProps} />);
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
      expect(screen.getByText(/could not be loaded/)).toBeInTheDocument();
      mockGetDocumentContent.mockResolvedValue('= Saved Content');
      await act(async () => { await jest.advanceTimersByTimeAsync(5000); });
      expect(screen.getByTestId('editor')).toHaveTextContent('= Saved Content');
    } finally {
      jest.useRealTimers();
    }
  });

  test('a file still being opened shows a placeholder, not an empty editor', () => {
    mockConnectionState = 'connecting';
    mockRefusal = null;
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
  });
});

const strips = () => screen.queryAllByText(/This project was deleted/);

test('ProjectEditorLayout — a file whose document was replaced is opened again', async () => {
  mockConnectionState = 'refused';
  mockRefusal = 'file-deleted';
  const found = { yjsStateId: 'y2', documentId: 'd1', role: 'observer' };
  mockGetCollabInfo.mockResolvedValue(found);
  render(<ProjectEditorLayout {...defaultProps} />);
  await waitFor(() => { expect(mockSelectFile).toHaveBeenCalledWith('n1', 'doc.adoc', '/doc.adoc', 'file', found); });
});

test('ProjectEditorLayout — others no longer see the line of a document that was replaced', async () => {
  const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
  act(() => { mockMoveCursorTo?.(7); });
  expect(mockPresence.cursorLine).toBe(7);

  mockConnectionState = 'refused';
  mockRefusal = 'file-deleted';
  mockGetCollabInfo.mockResolvedValue({ yjsStateId: 'y2', documentId: 'd1', role: 'observer' });
  rerender(<ProjectEditorLayout {...defaultProps} />);

  await waitFor(() => { expect(mockPresence.cursorLine).toBeNull(); });
});

describe('ProjectEditorLayout — a project that is deleted while it is open', () => {
  test('says so once, leads back to the projects and takes no more typing', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(strips()).toHaveLength(0);
    expect(mockPresence.enabled).toBe(true);

    act(() => { mockPresence.onProjectEnd?.('project-deleted'); });

    expect(strips()).toHaveLength(1);
    const strip = within(screen.getByTestId('collab-banner-refused'));
    expect(strip.getByRole('link', { name: 'Back to projects' })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByTestId('editor')).toHaveAttribute('data-can-edit', 'false');
    // Presence leaves its room and does not come back.
    expect(mockPresence.enabled).toBe(false);
  });

  test('says so once when the editing session is what ended', () => {
    mockConnectionState = 'refused';
    mockRefusal = 'project-deleted';
    mockEndedProject = { projectId: 'p1', end: 'project-deleted' };
    mockUnsent = 'waiting';
    render(<ProjectEditorLayout {...defaultProps} />);
    expect(strips()).toHaveLength(1);
    expect(strips()[0]).toHaveTextContent(/What you typed last was not saved/);
    // The page says it, so the editor's own banner has nothing to say.
    expect(screen.getByTestId('editor')).toHaveAttribute('data-connection', 'refused');
    expect(screen.getByTestId('editor')).toHaveAttribute('data-has-notice', 'false');
    // The text stays there to be read.
    expect(screen.getByTestId('editor')).toHaveAttribute('data-collab-role', 'editor');
    expect(mockPresence.enabled).toBe(false);
  });

  test('stays said when another file is opened, whichever connection heard of it', () => {
    mockConnectionState = 'refused';
    mockRefusal = 'project-deleted';
    mockEndedProject = { projectId: 'p1', end: 'project-deleted' };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    // The next file has a session of its own, which knows nothing yet.
    mockConnectionState = 'connecting';
    mockRefusal = null;
    mockEndedProject = null;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(strips()).toHaveLength(1);
    expect(mockPresence.enabled).toBe(false);
  });

  test('is not said of another project while the ended session is still there', () => {
    mockConnectionState = 'refused';
    mockRefusal = 'project-deleted';
    mockEndedProject = { projectId: 'p1', end: 'project-deleted' };
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    rerender(<ProjectEditorLayout {...defaultProps} projectId="p2" />);
    expect(strips()).toHaveLength(0);
    expect(mockPresence.enabled).toBe(true);
  });

  test('is not said of another project opened next', () => {
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    act(() => { mockPresence.onProjectEnd?.('project-deleted'); });
    rerender(<ProjectEditorLayout {...defaultProps} projectId="p2" />);
    expect(strips()).toHaveLength(0);
  });

  test('stops reading the saved text, and does not promise to keep trying', async () => {
    jest.useFakeTimers();
    try {
      mockConnectionState = 'refused';
      mockRefusal = 'project-deleted';
      mockEndedProject = { projectId: 'p1', end: 'project-deleted' };
      mockHasSynced = false;
      mockGetDocumentContent.mockRejectedValue(new Error('Forbidden'));
      render(<ProjectEditorLayout {...defaultProps} />);
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      const reads = mockGetDocumentContent.mock.calls.length;
      await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
      expect(mockGetDocumentContent.mock.calls.length).toBe(reads);
      expect(screen.getByText('The text of this file could not be loaded.')).toBeInTheDocument();
      expect(screen.queryByText(/keeps trying/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('ProjectEditorLayout — a file whose text is missing when it is opened', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    mockConnectionState = 'refused';
    mockRefusal = 'text-missing';
    mockHasSynced = false;
    mockGetDocumentContent.mockRejectedValue(new Error('Not found'));
    mockGetCollabInfo.mockResolvedValue(null);
  });
  afterEach(() => { jest.useRealTimers(); });

  test('is not shown as an empty one: the page says what is wrong and what can be done', async () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    expect(screen.queryByTestId('editor')).not.toBeInTheDocument();
    expect(screen.getByText(/text of this file is not on the server at the moment.*ask an administrator.*deleted and created again/)).toBeInTheDocument();
    expect(screen.queryByText(/could not be loaded/)).not.toBeInTheDocument();
  });

  test('opens normally once the text is back', async () => {
    const { rerender } = render(<ProjectEditorLayout {...defaultProps} />);
    await act(async () => { await jest.advanceTimersByTimeAsync(0); });
    mockConnectionState = 'synced';
    mockRefusal = null;
    mockHasSynced = true;
    rerender(<ProjectEditorLayout {...defaultProps} />);
    expect(screen.getByTestId('editor')).toHaveAttribute('data-can-edit', 'true');
    expect(screen.queryByText(/not on the server/)).not.toBeInTheDocument();
  });
});

describe('ProjectEditorLayout — a file that is deleted while it is open', () => {
  beforeEach(() => {
    mockConnectionState = 'refused';
    mockRefusal = 'file-deleted';
    mockGetCollabInfo.mockResolvedValue(null);
  });

  test('keeps its text on the page, to be copied but not typed in, and keeps the project open', () => {
    render(<ProjectEditorLayout {...defaultProps} />);
    const editor = screen.getByTestId('editor');
    expect(editor).toHaveAttribute('data-can-edit', 'false');
    expect(editor).toHaveAttribute('data-collab-role', 'editor');
    expect(editor).toHaveTextContent(/This file was deleted/);
    expect(within(editor).getByRole('button', { name: 'Copy text' })).toBeInTheDocument();
    expect(strips()).toHaveLength(0);
    expect(mockPresence.enabled).toBe(true);
  });

  test('does not go on reading the text of one that never opened', async () => {
    jest.useFakeTimers();
    try {
      mockHasSynced = false;
      mockGetDocumentContent.mockRejectedValue(new Error('Not found'));
      render(<ProjectEditorLayout {...defaultProps} />);
      await act(async () => { await jest.advanceTimersByTimeAsync(0); });
      const reads = mockGetDocumentContent.mock.calls.length;
      await act(async () => { await jest.advanceTimersByTimeAsync(20_000); });
      expect(mockGetDocumentContent.mock.calls.length).toBe(reads);
      expect(screen.queryByText(/keeps trying/)).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });
});
