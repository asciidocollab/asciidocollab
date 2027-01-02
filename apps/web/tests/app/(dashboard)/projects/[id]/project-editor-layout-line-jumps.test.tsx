import React from 'react';
import { render, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { ProjectEditorLayout } from '@/app/(dashboard)/dashboard/projects/[id]/project-editor-layout';
import { useEditorMount } from '@/hooks/use-editor-mount';
import { fileContentUrl } from '@/lib/api/file-content';
import type { SectionOutlineEntry } from '@/lib/codemirror/asciidoc-outline';
import type { FileTreeNode } from '@/components/file-tree/types';
import { indexOf } from '../../../../lib/codemirror/helpers/index-of';

// Every way to ask for a line, with the real file tree, the real selection of a file and the real cursor: what
// counts is the line the cursor is in, in the file that is then open.

jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh: jest.fn() }) }));
jest.mock('@/contexts/current-user-context', () => ({
  useCurrentUser: () => ({ userId: 'u-test', displayName: 'Ana Costa', email: 'ana@example.com' }),
}));
jest.mock('@/hooks/use-pdf-export', () => ({
  usePdfExport: () => ({ exportPdf: jest.fn(), isExporting: false, diagnostics: [], error: null }),
}));
jest.mock('@/hooks/use-html-export', () => ({
  useHtmlExport: () => ({ exportHtml: jest.fn(), isExporting: false, failures: [], error: null }),
}));
jest.mock('@/hooks/use-project-render-config', () => ({
  useProjectRenderConfig: () => ({ config: {}, loading: false, saving: false, error: null, save: jest.fn() }),
}));
jest.mock('@/hooks/use-pdf-preview', () => ({
  usePdfPreview: () => ({ pdf: undefined, isRendering: false, diagnostics: [] }),
}));
jest.mock('@/components/pdf-preview-panel', () => ({
  PdfPreviewPanel: ({ scrollToLine, onCollapse, onToggleScrollSync, onPreviewModeChange }: {
    scrollToLine: { line: number } | null;
    onCollapse: () => void;
    onToggleScrollSync: () => void;
    onPreviewModeChange: (mode: 'html' | 'pdf') => void;
  }) => (
    <div>
      <output data-testid="asked-of-the-preview">{scrollToLine?.line ?? 'nothing'}</output>
      <button onClick={onCollapse}>hide the preview</button>
      <button onClick={onToggleScrollSync}>follow the editor</button>
      <button onClick={() => onPreviewModeChange('html')}>HTML</button>
    </div>
  ),
}));
jest.mock('@/components/theme-editor/theme-editor', () => ({ ThemeEditor: () => null }));
jest.mock('@/lib/create-harper-worker', () => ({ createHarperEngine: () => ({}) }));
jest.mock('@/lib/codemirror/asciidoc-language', () => ({ asciidoc: () => [] }));
jest.mock('@/hooks/use-git-status', () => ({
  useGitStatus: () => ({ status: null, connected: false, loading: false, error: null, refetch: jest.fn() }),
}));
jest.mock('@/hooks/use-git-tree-status', () => ({
  useGitTreeStatus: () => ({ statusByFileNodeId: {}, loading: false, error: null, refetch: jest.fn() }),
}));
jest.mock('@/hooks/use-git-auto-refresh', () => ({ useGitAutoRefresh: () => false }));
jest.mock('@/hooks/use-active-agents', () => ({
  useActiveAgents: () => ({ agents: [], status: 'ready', complete: true, reload: jest.fn() }),
}));
jest.mock('@/lib/api/review-queue', () => ({
  reviewQueueApi: { count: async () => ({ suggestions: 0, pendingActions: 0, total: 0 }), queue: jest.fn() },
}));
jest.mock('@/hooks/use-file-tree-events', () => ({ useFileTreeEvents: () => {} }));
jest.mock('@/hooks/use-project-presence', () => ({ useProjectPresence: () => new Map() }));
jest.mock('@/hooks/use-collab-document', () => ({
  useCollabDocument: () => ({ doc: null, awareness: null, connectionState: 'synced' }),
}));
// The files are read from the server as plain text.
jest.mock('@/lib/api/collab', () => ({ getCollabDocumentInfo: async () => null }));
jest.mock('@/lib/api/members', () => ({
  membersApi: { list: jest.fn().mockResolvedValue({ data: { members: [] } }) },
}));
jest.mock('@/hooks/use-review-items', () => ({
  useReviewItems: () => ({ threads: [], ranges: [], anchorStates: new Map(), status: 'ready', refetch: jest.fn() }),
}));
jest.mock('react-resizable-panels', () => ({
  PanelGroup: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  PanelResizeHandle: () => <div />,
}));

const mockFiles: Record<string, string> = {
  'book.adoc': '= Lending\n\ninclude::chapter.adoc[]\n\nDeep.\n\nLast.\n',
  'chapter.adoc': 'Lend one.\n\nLend two.\n\nLend three.\n\nLend four.\n',
};
const mockIndex = indexOf('book', (id) => mockFiles[`${id}.adoc`] ?? null, (_from, target) => target.replace('.adoc', ''), undefined, (id) => `${id}.adoc`);
/** Whether the list of the project's files has arrived. */
let mockFilesAreKnown = true;
jest.mock('@/hooks/use-project-symbol-index', () => ({
  useProjectSymbolIndex: ({ openFileId }: { openFileId: string | null }) => {
    Object.defineProperty(mockIndex, 'activeFileId', { configurable: true, get: () => openFileId });
    const index = mockFilesAreKnown ? mockIndex : null;
    return {
      index, getIndex: () => index, getFiles: () => mockFiles, hasFile: () => false,
      refresh: jest.fn(), loadDocument: jest.fn(), reachableDocVersion: 0,
    };
  },
}));

/** The editor itself, without what stands around it. */
function MockEditor({ fileNodeId, content, canEdit, initialLine, revealRequest, onNavigateToXref, onNavigateToFile, onCursorLineChange, onLineClick, onScrollLine, onSelectionLine }: {
  fileNodeId: string;
  content: string;
  canEdit: boolean;
  initialLine?: number;
  revealRequest?: { line: number; nonce: number } | null;
  onNavigateToXref: (target: { fileId: string; path: string; line: number; sameFile: boolean }) => void;
  onNavigateToFile: (path: string) => void;
  onCursorLineChange: (line: number) => void;
  onLineClick?: (line: number) => void;
  onScrollLine?: (line: number) => void;
  onSelectionLine?: (line: number) => void;
}) {
  const [line, setLine] = React.useState<number | null>(null);
  const [told, setTold] = React.useState<number | null>(null);
  const { containerReference, viewReference } = useEditorMount({
    content, canEdit, initialLine, revealRequest, asciidocEditing: false, spellcheckEnabled: false, includePaths: [],
    onDocChange: () => {},
    onCursorChange: (position) => { setLine(position.line); onCursorLineChange(position.line); },
    onOutlineChange: () => {},
    onSelectionLine: (selected) => { setTold(selected); onSelectionLine?.(selected); },
  });
  // The line that the file opened at.
  React.useEffect(() => {
    const state = viewReference.current?.state;
    if (state !== undefined) setLine(state.doc.lineAt(state.selection.main.head).number);
  }, [viewReference]);
  return (
    <div>
      <output data-testid="cursor">{`${fileNodeId}:${line}`}</output>
      <output data-testid="told">{told}</output>
      <div ref={containerReference} />
      <button onClick={() => viewReference.current?.dispatch({ selection: { anchor: 0 } })}>go to the top</button>
      <button onClick={() => { setTold(5); onScrollLine?.(5); }}>scroll to line 5</button>
      <button onClick={() => onLineClick?.(3)}>line 3 in the editor</button>
      <button onClick={() => onNavigateToXref({ fileId: 'chapter', path: 'chapter.adoc', line: 3, sameFile: false })}>reference to the chapter</button>
      <button onClick={() => onNavigateToFile('chapter.adoc')}>include of the chapter</button>
    </div>
  );
}
jest.mock('@/components/editor/asciidoc-editor', () => ({ AsciiDocEditor: MockEditor }));

jest.mock('@/components/asciidoc-preview', () => ({
  AsciiDocPreview: ({ openFilePath, scrollToLine, onCollapse, onToggleScrollSync, onPreviewModeChange, onNavigateToSource }: {
    openFilePath: string | undefined;
    scrollToLine: { line: number } | null;
    onCollapse: () => void;
    onToggleScrollSync: () => void;
    onPreviewModeChange: (mode: 'html' | 'pdf') => void;
    onNavigateToSource: (line: number, path: string | undefined) => void;
  }) => (
    <div>
      <output data-testid="asked-of-the-preview">{scrollToLine?.line ?? 'nothing'}</output>
      <button onClick={onCollapse}>hide the preview</button>
      <button onClick={onToggleScrollSync}>follow the editor</button>
      <button onClick={() => onPreviewModeChange('pdf')}>PDF</button>
      <button onClick={() => onNavigateToSource(5, openFilePath)}>line 5 of the page</button>
      <button onClick={() => onNavigateToSource(5, 'book.adoc')}>Deep.</button>
      <button onClick={() => onNavigateToSource(7, 'book.adoc')}>Last.</button>
      <button onClick={() => onNavigateToSource(1, 'chapter.adoc')}>Lend one.</button>
      <button onClick={() => onNavigateToSource(5, 'chapter.adoc')}>Lend three.</button>
      <button onClick={() => onNavigateToSource(5, 'removed.adoc')}>Removed.</button>
      <button onClick={() => onNavigateToSource(5, 'parts')}>A folder.</button>
    </div>
  ),
  isAsciiDocFile: (name: string) => name.endsWith('.adoc'),
}));
jest.mock('@/components/editor/left-panel', () => ({
  LeftPanel: ({ filesSlot, outlineSlot, searchSlot }: Record<'filesSlot' | 'outlineSlot' | 'searchSlot', React.ReactNode>) => (
    <div>{filesSlot}{outlineSlot}{searchSlot}</div>
  ),
}));
jest.mock('@/components/editor/outline-view', () => ({
  OutlineView: ({ onHeadingClick }: { onHeadingClick: (entry: Partial<SectionOutlineEntry>) => void }) => (
    <div>
      <button onClick={() => onHeadingClick({ line: 9, sourceLine: 3, isOpenFile: false, sourcePath: 'chapter.adoc' })}>heading in the chapter</button>
      <button onClick={() => onHeadingClick({ line: 7, isOpenFile: true })}>heading on line 7</button>
    </div>
  ),
}));
jest.mock('@/components/editor/search-view', () => ({
  SearchView: ({ onNavigate }: { onNavigate: (target: { fileNodeId: string; path: string; line: number }) => void }) => (
    <div>
      <button onClick={() => onNavigate({ fileNodeId: 'chapter', path: 'chapter.adoc', line: 3 })}>result in the chapter</button>
      <button onClick={() => onNavigate({ fileNodeId: 'book', path: 'book.adoc', line: 7 })}>result in the book</button>
    </div>
  ),
}));
jest.mock('@/components/file-tree/file-tree-node', () => ({
  FileTreeNode: ({ node, onSelect }: { node: FileTreeNode; onSelect: (...file: [string, string, string, 'file' | 'folder']) => void }) => (
    <button onClick={() => onSelect(node.id, node.name, node.path, node.type)}>{`file ${node.name}`}</button>
  ),
}));

const inTheTree = (id: string, name: string, type: 'file' | 'folder'): FileTreeNode => (
  { id, name, type, path: `/${name}`, parentId: 'root', children: [] }
);
const TREE: FileTreeNode = {
  id: 'root', name: '', type: 'folder', path: '/', parentId: null,
  children: [inTheTree('book', 'book.adoc', 'file'), inTheTree('chapter', 'chapter.adoc', 'file'), inTheTree('parts', 'parts', 'folder')],
};

/** What lets a text come from the server; null when nothing holds it back. */
let arrival: Promise<void> | null = null;

/** Answers with the tree, or with the text of a file. */
async function serve(input: RequestInfo | URL): Promise<object> {
  const id = ['book', 'chapter'].find((file) => String(input) === fileContentUrl('p1', file));
  if (id === undefined) return { ok: true, json: async () => TREE };
  await arrival;
  return { ok: true, headers: new Headers({ 'Content-Type': 'text/plain' }), text: async () => mockFiles[`${id}.adoc`] };
}

const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const expectCursorIn = (place: string) => waitFor(() => expect(screen.getByTestId('cursor')).toHaveTextContent(new RegExp(`^${place}$`)));

/** Opens the project with the book in the editor. */
async function openTheBook() {
  render(
    <ProjectEditorLayout
      projectId="p1" projectName="Library" projectDescription={null} projectLanguage="en" mainFileNodeId="book" userId="u-test"
      canManage={false} canEdit canModifyFiles canManageDictionary
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: 'file book.adoc' }));
  await expectCursorIn('book:1');
}

beforeEach(() => {
  localStorage.clear();
  arrival = null;
  mockFilesAreKnown = true;
  globalThis.fetch = jest.fn(serve) as jest.Mock;
});

describe('a line that is asked for', () => {
  test('a click on the book and then on an included file leads to the line of each', async () => {
    await openTheBook();
    click('Deep.');
    await expectCursorIn('book:5');
    click('Lend one.');
    await expectCursorIn('chapter:1');
    click('Lend three.');
    await expectCursorIn('chapter:5');
    click('Last.');
    await expectCursorIn('book:7');
  });

  test.each([
    ['a heading of the outline', 'heading in the chapter', 'heading on line 7'],
    ['a search result', 'result in the chapter', 'result in the book'],
    ['a cross reference', 'reference to the chapter', 'Last.'],
  ])('%s leads to its line in another file, whatever was asked for before', async (_, other, own) => {
    await openTheBook();
    click(own);
    await expectCursorIn('book:7');
    click(other);
    await expectCursorIn('chapter:3');
  });

  test('a second click on the same place leads there again', async () => {
    await openTheBook();
    click('Deep.');
    await expectCursorIn('book:5');
    click('go to the top');
    await expectCursorIn('book:1');
    click('Deep.');
    await expectCursorIn('book:5');
  });

  test('a click while the file is loading leads to the line that was clicked last', async () => {
    await openTheBook();
    let arrive: (() => void) | undefined;
    arrival = new Promise((resolve) => { arrive = resolve; });
    click('Lend one.');
    await waitFor(() => expect(screen.queryByTestId('cursor')).not.toBeInTheDocument());
    click('Lend three.');
    await act(async () => arrive?.());
    await expectCursorIn('chapter:5');
  });

  test('a file opens where the cursor was left, not at a line asked for earlier', async () => {
    await openTheBook();
    click('Deep.');
    await expectCursorIn('book:5');
    click('go to the top');
    await expectCursorIn('book:1');
    click('include of the chapter');
    await expectCursorIn('chapter:1');
    click('file book.adoc');
    await expectCursorIn('book:1');
  });

  test('a file picked again in the tree opens where the cursor was left', async () => {
    await openTheBook();
    click('Lend one.');
    await expectCursorIn('chapter:1');
    click('Lend three.');
    await expectCursorIn('chapter:5');
    click('Deep.');
    await expectCursorIn('book:5');
    click('file chapter.adoc');
    await expectCursorIn('chapter:5');
  });

  test.each(['Removed.', 'A folder.'])('a click that opens no file (%s) changes nothing in the file opened next', async (place) => {
    await openTheBook();
    click(place);
    click('file chapter.adoc');
    await expectCursorIn('chapter:1');
  });

  test('the preview knows the file of its page before the list of the files is there', async () => {
    mockFilesAreKnown = false;
    await openTheBook();
    click('line 5 of the page');
    await expectCursorIn('book:5');
    click('file chapter.adoc');
    await expectCursorIn('chapter:1');
    click('line 5 of the page');
    await expectCursorIn('chapter:5');
  });
});

const askedOfThePreview = () => screen.getByTestId('asked-of-the-preview').textContent;
/** Waits until the editor has told a line: the one it was scrolled to, or the one the cursor went to. */
const expectTold = (line: number) => waitFor(() => expect(screen.getByTestId('told')).toHaveTextContent(new RegExp(`^${line}$`)));

/** Opens the book and clicks on its third line, so that the preview goes there. */
async function askForLine3() {
  await openTheBook();
  click('line 3 in the editor');
  expect(askedOfThePreview()).toBe('3');
}

describe('a preview that starts to follow the editor, or is opened again', () => {
  test('goes to the line the cursor went to meanwhile', async () => {
    await askForLine3();
    click('follow the editor');
    click('hide the preview');
    click('heading on line 7');
    await expectTold(7);
    click('expand preview');
    expect(askedOfThePreview()).toBe('7');
  });

  test('goes to no line when it does not follow the editor', async () => {
    await askForLine3();
    click('hide the preview');
    click('expand preview');
    expect(askedOfThePreview()).toBe('nothing');
  });

  test('goes to no earlier line after the PDF when it does not follow the editor', async () => {
    await askForLine3();
    click('PDF');
    click('HTML');
    expect(askedOfThePreview()).toBe('nothing');
  });

  test('stays where the editor is after the PDF when it follows the editor', async () => {
    await openTheBook();
    click('follow the editor');
    click('line 3 in the editor');
    click('PDF');
    click('HTML');
    expect(askedOfThePreview()).toBe('3');
  });

  test('goes to the cursor when it starts to follow the editor in the PDF', async () => {
    await askForLine3();
    click('heading on line 7');
    await expectTold(7);
    click('PDF');
    expect(askedOfThePreview()).toBe('nothing');
    click('follow the editor');
    expect(askedOfThePreview()).toBe('7');
  });

  test('goes to the cursor when it starts to follow the editor after the PDF was opened again', async () => {
    await askForLine3();
    click('heading on line 7');
    await expectTold(7);
    click('PDF');
    click('hide the preview');
    click('expand preview');
    expect(askedOfThePreview()).toBe('nothing');
    click('follow the editor');
    expect(askedOfThePreview()).toBe('7');
  });

  test('goes to the cursor each time it starts to follow the editor in the HTML', async () => {
    await openTheBook();
    click('heading on line 7');
    await expectTold(7);
    click('follow the editor');
    expect(askedOfThePreview()).toBe('7');
    click('follow the editor');
    click('line 3 in the editor');
    expect(askedOfThePreview()).toBe('3');
    click('follow the editor');
    expect(askedOfThePreview()).toBe('7');
  });

  test('goes to the part that the editor was scrolled to, not to the cursor', async () => {
    await openTheBook();
    click('scroll to line 5');
    click('follow the editor');
    expect(askedOfThePreview()).toBe('5');
    click('hide the preview');
    click('expand preview');
    expect(askedOfThePreview()).toBe('5');
  });

  test('goes to the part that the editor was scrolled to while the preview was closed', async () => {
    await openTheBook();
    click('follow the editor');
    click('heading on line 7');
    await expectTold(7);
    click('hide the preview');
    click('scroll to line 5');
    click('expand preview');
    expect(askedOfThePreview()).toBe('5');
  });

  test.each([['another file', 'chapter'], ['the same file again', 'book']])('forgets what the editor showed when somebody opens %s', async (_, file) => {
    await openTheBook();
    click('scroll to line 5');
    click(`file ${file}.adoc`);
    await expectCursorIn(`${file}:1`);
    click('follow the editor');
    expect(askedOfThePreview()).not.toBe('5');
  });
});
