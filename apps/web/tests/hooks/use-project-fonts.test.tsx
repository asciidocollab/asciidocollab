import { act, renderHook, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { useProjectFonts } from '@/hooks/use-project-fonts';
import { useProjectFileChanges, type ProjectFileChangeHandlers } from '@/hooks/use-project-file-changes';
import type { FileTreeNode } from '@/components/file-tree/types';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { fetchProjectAsset } from '@/lib/pdf/fetch-project-asset';

jest.mock('@/hooks/use-project-file-changes', () => ({ useProjectFileChanges: jest.fn() }));
jest.mock('@/lib/api/file-tree', () => ({ fetchProjectFileTree: jest.fn() }));
jest.mock('@/lib/pdf/fetch-project-asset', () => ({ fetchProjectAsset: jest.fn() }));

const FONT = new Uint8Array(readFileSync(path.join(__dirname, '../../e2e/pdf-parity/print-fidelity/fixtures/project-font/source/project-mono-regular.ttf')));
const BOLD = new Uint8Array(readFileSync(path.join(__dirname, '../../e2e/pdf-parity/print-fidelity/fixtures/project-font/source/project-mono-bold.ttf')));

const tree = jest.mocked(fetchProjectFileTree);
const asset = jest.mocked(fetchProjectAsset);

/** What the hook does when files of the project change. */
function changes(): ProjectFileChangeHandlers {
  const call = jest.mocked(useProjectFileChanges).mock.lastCall;
  if (call === undefined) throw new Error('the hook watches no files');
  return call[1];
}

function projectHas(...names: string[]) {
  const children = names.map((name): FileTreeNode => ({ id: name, name, path: `/${name}`, type: 'file', parentId: 'root', children: [] }));
  tree.mockResolvedValue({ id: 'root', name: '', path: '/', type: 'folder', parentId: null, children });
}

beforeEach(() => {
  jest.clearAllMocks();
  projectHas('a.ttf', 'book.adoc');
  asset.mockResolvedValue(FONT);
});

const start = (projectId: string | undefined = 'p') => renderHook(() => useProjectFonts(projectId, 'my-theme.yml'));

describe('the fonts of a project', () => {
  it('knows the files at once and looks into them when asked', async () => {
    const { result } = start();
    await waitFor(() => expect(result.current.files).toEqual(new Set(['a.ttf'])));
    expect(asset).not.toHaveBeenCalled();

    act(() => result.current.load());
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.fonts).toMatchObject([{ name: 'Liberation Mono', paths: { normal: 'a.ttf', bold: 'a.ttf' } }]);
    expect(asset.mock.calls).toEqual([['p', 'a.ttf']]);
  });

  it('looks again into a file that changed, and into no other', async () => {
    projectHas('a.ttf', 'b.ttf');
    const { result } = start();
    act(() => result.current.load());
    await waitFor(() => expect(result.current.fonts).toHaveLength(2));
    asset.mockClear();
    asset.mockResolvedValue(BOLD);

    act(() => changes().onFileChanged('b.ttf'));
    await waitFor(() => expect(result.current.fonts[0].paths.bold).toBe('b.ttf'));
    expect(asset.mock.calls).toEqual([['p', 'b.ttf']]);

    act(() => changes().onAllFilesChanged());
    await waitFor(() => expect(asset).toHaveBeenCalledTimes(3));
  });

  it('says which files are of no use', async () => {
    projectHas('a.ttf', 'cut.ttf');
    asset.mockImplementation(async (_project, name) => (name === 'cut.ttf' ? FONT.slice(0, 40) : FONT));
    const { result } = start();
    act(() => result.current.load());
    await waitFor(() => expect(result.current.unusable).toEqual(['cut.ttf']));
    expect(result.current).toMatchObject({ unread: [], fonts: [{ name: 'Liberation Mono' }] });
    act(() => result.current.load());
    await act(async () => {});
    expect(asset).toHaveBeenCalledTimes(2);
  });

  it('asks again for a file that could not be loaded, and does not call it useless', async () => {
    projectHas('a.ttf', 'slow.ttf');
    asset.mockImplementation(async (_project, name) => (name === 'slow.ttf' ? null : FONT));
    const { result } = start();
    act(() => result.current.load());
    await waitFor(() => expect(result.current.unread).toEqual(['slow.ttf']));
    expect(result.current.unusable).toEqual([]);
    expect(result.current.fonts).toHaveLength(1);

    asset.mockClear();
    asset.mockResolvedValue(BOLD);
    act(() => {
      result.current.load();
      result.current.load();
    });
    await waitFor(() => expect(result.current.fonts[0].paths.bold).toBe('slow.ttf'));
    expect(result.current.unread).toEqual([]);
    expect(asset.mock.calls).toEqual([['p', 'slow.ttf']]);
  });

  it('shows nothing of an earlier project, whose answers come late', async () => {
    const answers: (() => void)[] = [];
    asset.mockImplementation((project) => (project === 'p' ? new Promise((resolve) => answers.push(() => resolve(FONT))) : Promise.resolve(BOLD)));
    const { result, rerender } = renderHook(({ project }) => useProjectFonts(project, 'my-theme.yml'), { initialProps: { project: 'p' } });
    await waitFor(() => expect(result.current.files).toBeDefined());
    act(() => result.current.load());
    await waitFor(() => expect(answers).toHaveLength(1));

    const { promise, resolve } = Promise.withResolvers<FileTreeNode>();
    tree.mockReturnValueOnce(promise);
    rerender({ project: 'second' });
    const list = () => resolve({ id: 'root', name: '', path: '/', type: 'folder', parentId: null, children: [{ id: 'z', name: 'z.ttf', path: '/z.ttf', type: 'file', parentId: 'root', children: [] }] });
    projectHas('b.ttf');
    rerender({ project: 'third' });
    await waitFor(() => expect(result.current.fonts[0]?.paths.bold).toBe('b.ttf'));
    await act(async () => {
      list();
      for (const answer of answers) answer();
      await promise;
    });
    expect(result.current.files).toEqual(new Set(['b.ttf']));
    expect(result.current.fonts).toMatchObject([{ paths: { bold: 'b.ttf' } }]);
  });

  it('says that the list could not be loaded, and asks for it again', async () => {
    tree.mockRejectedValueOnce(new Error('offline'));
    const { result } = start();
    await waitFor(() => expect(result.current.isListMissing).toBe(true));
    expect(result.current).toMatchObject({ files: undefined, isLoading: false, fonts: [] });

    act(() => result.current.load());
    expect(result.current).toMatchObject({ isListMissing: false, isLoading: true });
    await waitFor(() => expect(result.current.fonts).toHaveLength(1));
    expect(result.current.isLoading).toBe(false);
  });

  it('keeps the fonts it has when the list cannot be loaded again', async () => {
    const { result } = start();
    act(() => result.current.load());
    await waitFor(() => expect(result.current.fonts).toHaveLength(1));
    tree.mockRejectedValue(new Error('offline'));
    await act(async () => changes().onFileChanged('b.ttf'));
    expect(result.current).toMatchObject({ isListMissing: false, isLoading: false, fonts: [{ name: 'Liberation Mono' }] });
  });

  it('pays no attention to a list that fails after the editor has closed', async () => {
    const { promise, reject } = Promise.withResolvers<FileTreeNode>();
    tree.mockReturnValue(promise);
    const { result, unmount } = start();
    unmount();
    await act(async () => reject(new Error('offline')));
    expect(result.current.isListMissing).toBe(false);
  });

  it('knows no files outside of a project', () => {
    const { result } = renderHook(() => useProjectFonts(undefined, 'my-theme.yml'));
    act(() => result.current.load());
    expect(tree).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ isLoading: false, isListMissing: false });
  });
});
