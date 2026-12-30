import { act, renderHook, waitFor } from '@testing-library/react';
import { useProjectAuxiliaryTextCache } from '@/hooks/use-auxiliary-text-cache';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import { getDocumentContent } from '@/lib/api/file-content';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import type { FileTreeNode } from '@/components/file-tree/types';

jest.mock('@/lib/api/file-content', () => ({ getDocumentContent: jest.fn() }));
jest.mock('@/lib/api/file-tree', () => ({ fetchProjectFileTree: jest.fn() }));
jest.mock('@/hooks/use-file-tree-events', () => ({ useFileTreeEvents: jest.fn() }));

const mockContent = jest.mocked(getDocumentContent);

function tree(): FileTreeNode {
  return {
    id: 'root',
    name: 'root',
    type: 'folder',
    path: '/',
    parentId: null,
    children: [
      { id: 'theme', name: 'corporate-theme.yml', type: 'file', path: '/corporate-theme.yml', parentId: 'root', children: [] },
      { id: 'colors', name: 'colors.yml', type: 'file', path: '/colors.yml', parentId: 'root', children: [] },
    ],
  };
}

describe('useProjectAuxiliaryTextCache', () => {
  it('says when everything asked for has been answered, with the themes a theme extends', async () => {
    jest.mocked(fetchProjectFileTree).mockResolvedValue(tree());
    mockContent.mockImplementation(async (_projectId, id) => (id === 'theme' ? 'extends: ./colors.yml\n' : 'page: {}\n'));
    const { result, rerender } = renderHook(({ nonce }) => useProjectAuxiliaryTextCache('p1', nonce, null), {
      initialProps: { nonce: 0 },
    });
    // A second read begins while the first is under way.
    rerender({ nonce: 1 });
    const before = result.current.auxiliaryVersion;
    await act(() => result.current.whenAuxiliaryFilesLoaded());
    expect(Object.keys(result.current.getAuxiliaryFiles()).toSorted()).toEqual(['colors.yml', 'corporate-theme.yml']);
    expect(result.current.auxiliaryVersion).toBeGreaterThan(before);
  });

  it('asks again for a list of files that could not be read, and for a theme that did not arrive', async () => {
    jest.mocked(fetchProjectFileTree).mockReset().mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(tree());
    mockContent.mockReset().mockRejectedValueOnce(new Error('503')).mockRejectedValueOnce(new Error('503')).mockResolvedValue('page: {}\n');
    const { result } = renderHook(() => useProjectAuxiliaryTextCache('p1', 0, null));
    await act(async () => expect(await result.current.whenAuxiliaryFilesLoaded()).toBeUndefined());
    await act(async () => expect(await result.current.whenAuxiliaryFilesLoaded()).toEqual(['corporate-theme.yml', 'colors.yml']));
    expect(result.current.getAuxiliaryFiles()).toEqual({});
    const before = result.current.auxiliaryVersion;

    await act(async () => expect(await result.current.loadAuxiliaryFile('corporate-theme.yml')).toBe(false));
    expect(result.current.auxiliaryVersion).toBe(before);
    await act(async () => expect(await result.current.loadAuxiliaryFile('corporate-theme.yml')).toBe(true));
    expect(result.current.getAuxiliaryFiles()).toEqual({ 'corporate-theme.yml': 'page: {}\n' });
    expect(result.current.auxiliaryVersion).toBe(before + 1);
  });

  it('reads any file of the project once the list of files is there, and fails without the list', async () => {
    jest.mocked(fetchProjectFileTree).mockReset().mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(tree());
    mockContent.mockReset().mockResolvedValue('page: {}\n');
    const { result } = renderHook(() => useProjectAuxiliaryTextCache('p1', 0, null));

    await act(async () => expect(result.current.readAuxiliaryFile('colors.yml')).rejects.toThrow("The project's file list could not be loaded."));
    await act(async () => expect(await result.current.readAuxiliaryFile('colors.yml')).toBe('page: {}\n'));
    await act(async () => expect(await result.current.readAuxiliaryFile('none.json')).toBeUndefined());
  });

  it('takes the list of files that is known when it could not read one itself, and keeps its own otherwise', async () => {
    jest.mocked(fetchProjectFileTree).mockReset().mockRejectedValue(new Error('offline'));
    mockContent.mockReset().mockResolvedValue('page: {}\n');
    const { result } = renderHook(() => useProjectAuxiliaryTextCache('p1', 0, null));
    const known = new Map([['main', 'main.adoc'], ['theme', 'corporate-theme.yml']]);
    await act(async () => expect(await result.current.whenAuxiliaryFilesLoaded(known)).toEqual(['main.adoc', 'corporate-theme.yml']));
    expect(result.current.getAuxiliaryFiles()).toEqual({ 'corporate-theme.yml': 'page: {}\n' });
    expect(fetchProjectFileTree).toHaveBeenCalledTimes(1);
    await act(async () => expect(await result.current.whenAuxiliaryFilesLoaded(new Map())).toEqual(['main.adoc', 'corporate-theme.yml']));
  });

  it('keeps the newer list of files when an older one arrives after it', async () => {
    const withNew = tree();
    withNew.children = [...(withNew.children ?? []), { id: 'new', name: 'new-theme.yml', type: 'file', path: '/new-theme.yml', parentId: 'root', children: [] }];
    const first = Promise.withResolvers<FileTreeNode>();
    jest.mocked(fetchProjectFileTree).mockReset().mockReturnValueOnce(first.promise).mockResolvedValue(withNew);
    mockContent.mockResolvedValue('page: {}\n');
    const { result, rerender } = renderHook(({ nonce }) => useProjectAuxiliaryTextCache('p1', nonce, null), { initialProps: { nonce: 0 } });
    rerender({ nonce: 1 });
    await waitFor(() => expect(result.current.getAuxiliaryFiles()).toHaveProperty(['new-theme.yml']));
    await act(async () => first.resolve(tree()));
    expect(result.current.getAuxiliaryFiles()).toHaveProperty(['new-theme.yml']);
    expect(await result.current.whenAuxiliaryFilesLoaded()).toContain('new-theme.yml');
  });

  it('lists the files of the project before the themes among them have arrived', async () => {
    jest.mocked(fetchProjectFileTree).mockReset().mockResolvedValue(tree());
    const text = Promise.withResolvers<string>();
    mockContent.mockReset().mockReturnValue(text.promise);
    const { result, rerender } = renderHook(({ nonce, project }) => useProjectAuxiliaryTextCache(project, nonce, null), { initialProps: { nonce: 0, project: 'p1' } });
    expect(result.current.projectPaths).toBeUndefined();
    await waitFor(() => expect(result.current.projectPaths).toEqual(['corporate-theme.yml', 'colors.yml']));
    expect(result.current.getAuxiliaryFiles()).toEqual({});
    await act(async () => text.resolve('page: {}\n'));

    const listed = result.current.projectPaths;
    rerender({ nonce: 1, project: 'p1' });
    await act(() => result.current.whenAuxiliaryFilesLoaded());
    expect(result.current.projectPaths).toBe(listed);

    jest.mocked(fetchProjectFileTree).mockRejectedValue(new Error('offline'));
    rerender({ nonce: 1, project: 'p2' });
    expect(result.current.projectPaths).toBeUndefined();
    await act(() => result.current.whenAuxiliaryFilesLoaded());
    expect(result.current.projectPaths).toBeUndefined();
  });

  it('fetches what a typed text extends and signals it once', async () => {
    jest.mocked(fetchProjectFileTree).mockResolvedValue(tree());
    mockContent.mockResolvedValue('page: {}\n');
    const { result } = renderHook(() => useProjectAuxiliaryTextCache('p1', 0, null));
    await act(() => result.current.whenAuxiliaryFilesLoaded());
    const before = result.current.auxiliaryVersion;

    await act(() => result.current.loadThemeParents('corporate-theme.yml', 'extends: ./colors.yml\n'));
    await act(() => result.current.loadThemeParents('corporate-theme.yml', 'extends: ./colors.yml\n'));

    expect(result.current.getAuxiliaryFiles()['colors.yml']).toBe('page: {}\n');
    expect(result.current.auxiliaryVersion).toBe(before + 1);
  });

  it('reads the theme again after a git operation, which names no file', async () => {
    jest.mocked(fetchProjectFileTree).mockResolvedValue(tree());
    mockContent.mockResolvedValue('base:\n');
    const { result } = renderHook(() => useProjectAuxiliaryTextCache('p1', 0, null));
    await waitFor(() => expect(result.current.getAuxiliaryFiles()).toEqual({ 'corporate-theme.yml': 'base:\n' }));
    const versionBefore = result.current.auxiliaryVersion;

    mockContent.mockResolvedValue('base:\n  font-size: 12\n');
    act(() => jest.mocked(useFileTreeEvents).mock.lastCall?.[1].onTreeChanged?.({ type: 'tree-changed' }));

    await waitFor(() =>
      expect(result.current.getAuxiliaryFiles()).toEqual({ 'corporate-theme.yml': 'base:\n  font-size: 12\n' }),
    );
    expect(result.current.auxiliaryVersion).toBeGreaterThan(versionBefore);
  });
});
