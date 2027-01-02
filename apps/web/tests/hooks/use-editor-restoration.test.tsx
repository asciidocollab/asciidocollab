import { useCallback, useState } from 'react';
import { act, renderHook } from '@testing-library/react';
import { useEditorRestoration } from '@/app/(dashboard)/dashboard/projects/[id]/use-editor-restoration';
import { useFileSelection } from '@/hooks/use-file-selection';
import { rememberCursorLine, rememberFile } from '@/hooks/use-last-selection';
import { getCollabDocumentInfo } from '@/lib/api/collab';

jest.mock('@/components/asciidoc-preview', () => ({ isAsciiDocFile: () => true }));
jest.mock('@/lib/api/collab', () => ({ getCollabDocumentInfo: jest.fn() }));

const withState = (yjsStateId: string) => ({ yjsStateId, documentId: 'd', role: 'editor' as const });

/** The open file and its line, with a line that can be asked for in it. */
function useOpenFile() {
  const selection = useFileSelection('demo');
  const [revealRequest, setRevealRequest] = useState<{ line: number } | null>(null);
  const resetReveal = useCallback(() => setRevealRequest(null), []);
  const restoration = useEditorRestoration({ userId: 'ana', projectId: 'demo', ...selection, revealRequest, resetReveal });
  const isOpen = { document: selection.contentState.collab?.yjsStateId, line: restoration.initialLine };
  return { ...restoration, isOpen, askForLine: (line: number) => setRevealRequest({ line }) };
}

/** The editor with a file that was last left at line 3. */
async function editor() {
  rememberCursorLine('ana', 'demo', 'welcome', 3);
  const { result } = renderHook(useOpenFile);
  const does = (step: (open: ReturnType<typeof useOpenFile>) => void) => act(async () => step(result.current));
  return { does, selects: (line?: number) => does((open) => open.handleSelectFile('welcome', 'welcome.adoc', '/welcome.adoc', 'file', line)), result };
}

const isReplaced = (open: ReturnType<typeof useOpenFile>) => open.handleDocumentReplaced(withState('new'));

beforeEach(() => {
  localStorage.clear();
  jest.mocked(getCollabDocumentInfo).mockReset().mockResolvedValue(withState('old'));
});

describe('a file whose shared document is replaced while it is open', () => {
  it('stays at the line it was opened at, before its text is there', async () => {
    const { does, selects, result } = await editor();
    await selects(50);
    expect(result.current.isOpen).toEqual({ document: 'old', line: 50 });
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: 'new', line: 50 });
  });

  it('stays at a line that was asked for in it', async () => {
    const { does, selects, result } = await editor();
    await selects();
    await does((open) => open.askForLine(50));
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: 'new', line: 50 });
  });

  it('stays at the line that the cursor has just gone to', async () => {
    const { does, selects, result } = await editor();
    await selects(20);
    await does((open) => open.askForLine(30));
    await does((open) => open.handleCursorLineChange(50));
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: 'new', line: 50 });
  });

  it('stays at the line where it was left, when the page opened with it', async () => {
    rememberFile('ana', 'demo', { nodeId: 'welcome', nodeName: 'welcome.adoc', path: '/welcome.adoc', nodeType: 'file' });
    const { does, result } = await editor();
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: 'new', line: 3 });
  });

  it('opens at the top when it has no line yet', async () => {
    const { does, result } = await editor();
    await does((open) => open.handleSelectFile('new', 'new.adoc', '/new.adoc', 'file'));
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: 'new', line: undefined });
  });

  it('opens nothing when no file is open', async () => {
    const { does, result } = await editor();
    await does(isReplaced);
    expect(result.current.isOpen).toEqual({ document: undefined, line: undefined });
  });
});
