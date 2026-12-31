import { StrictMode } from 'react';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { FileTreeEventDto } from '@asciidocollab/shared';
import { useProjectSymbolIndex, type DocumentLoad } from '@/hooks/use-project-symbol-index';
import * as symbolIndex from '@/lib/codemirror/asciidoc-symbol-index';
import { NOTHING_READ } from '@/lib/codemirror/file-reading';
import { getDocumentContent } from '@/lib/api/file-content';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import { valueAt } from '../lib/codemirror/helpers/value-at';

jest.mock('@/lib/api/file-content', () => ({ getDocumentContent: jest.fn() }));
jest.mock('@/lib/api/file-tree', () => ({ fetchProjectFileTree: jest.fn() }));
// SSE subscription is irrelevant to these unit assertions.
jest.mock('@/hooks/use-file-tree-events', () => ({ useFileTreeEvents: jest.fn() }));

const mockGetContent = getDocumentContent as jest.MockedFunction<typeof getDocumentContent>;
const mockFetchTree = fetchProjectFileTree as jest.MockedFunction<typeof fetchProjectFileTree>;
const mockFileTreeEvents = useFileTreeEvents as jest.MockedFunction<typeof useFileTreeEvents>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

/** A manually-resolvable promise, for driving async ordering in superseded-build races. */
function makeDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((resolveFunction) => {
    resolve = resolveFunction;
  });
  return { promise, resolve };
}

/** Grab the latest (stable) SSE handlers the hook registered with useFileTreeEvents. */
function latestSseHandlers(): {
  onEvent: (event: FileTreeEventDto) => void;
  onContentChanged: (event: { type: 'content-changed'; fileNodeId: string }) => void;
  onReconnect: () => void;
  onConnected: () => void;
  onTreeChanged: () => void;
  onAgentFileChanged: () => void;
} {
  const calls = mockFileTreeEvents.mock.calls;
  const handlers = calls.at(-1)![1];
  return {
    onEvent: handlers.onFileTreeEvent!,
    onContentChanged: handlers.onContentChanged!,
    onReconnect: handlers.onReconnect!,
    onConnected: handlers.onConnected!,
    onTreeChanged: () => handlers.onTreeChanged!({ type: 'tree-changed' }),
    onAgentFileChanged: () => handlers.onAgentFileChanged!({ type: 'agent-file-changed', change: 'replaced', fileNodeId: 'n1', grantId: 'g1', approved: true }),
  };
}

// Tree: main.adoc → a.adoc + b.adoc; b.adoc → a.adoc (cycle/dup); c.adoc is unreachable.
const TREE = {
  id: 'root',
  name: '',
  type: 'folder',
  path: '',
  parentId: null,
  children: [
    { id: 'main', name: 'main.adoc', type: 'file', path: 'main.adoc', parentId: 'root', children: [] },
    { id: 'a', name: 'a.adoc', type: 'file', path: 'a.adoc', parentId: 'root', children: [] },
    { id: 'b', name: 'b.adoc', type: 'file', path: 'b.adoc', parentId: 'root', children: [] },
    { id: 'c', name: 'c.adoc', type: 'file', path: 'c.adoc', parentId: 'root', children: [] },
  ],
};

const CONTENT: Record<string, string> = {
  main: 'include::a.adoc[]\ninclude::b.adoc[]\n',
  a: '[[anchor-a]]\n== Section A\n',
  b: 'include::a.adoc[]\n[[anchor-b]]\nText.\n',
  c: 'unreachable\n',
};

beforeEach(() => {
  mockGetContent.mockReset();
  mockFetchTree.mockReset();
  mockFileTreeEvents.mockClear();
  mockFetchTree.mockResolvedValue(TREE as never);
  mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
    Promise.resolve(CONTENT[fileId] ?? ''),
  );
});

describe('useProjectSymbolIndex', () => {
  test('builds a cross-file index that resolves an anchor defined in an included file', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.index!.resolveXref('anchor-a')).not.toBe('unresolved');
    expect(result.current.index!.resolveXref('anchor-b')).not.toBe('unresolved');
    expect(result.current.index!.resolveXref('nope')).toBe('unresolved');
  });

  test("gives an image target the project's render options beneath the document's own lines, as they change", async () => {
    const { result, rerender } = renderHook(
      ({ projectAttributes }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', projectAttributes }),
      { initialProps: { projectAttributes: new Map([['imagesdir', 'proj']]) } },
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const folderAt = (content: string, line: number) => valueAt(result.current.index!.book, { file: 'a', content }, line, 'imagesdir');
    expect(folderAt('', 1)).toBe('proj');

    rerender({ projectAttributes: new Map([['imagesdir', 'pictures']]) });
    await waitFor(() => expect(folderAt('', 1)).toBe('pictures'));
    expect(folderAt(':imagesdir: own\n\nimage::x.png[]\n', 3)).toBe('own');
  });

  test('follows, fetches and indexes the includes a changed render option opens', async () => {
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      Promise.resolve(fileId === 'main' ? 'ifeval::["{doctype}" == "book"]\ninclude::c.adoc[]\nendif::[]\n' : (CONTENT[fileId] ?? '')),
    );
    const { result, rerender } = renderHook(
      ({ projectAttributes }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', projectAttributes }),
      { initialProps: { projectAttributes: new Map<string, string>() } },
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    // Past the debounced rebuild that follows the first one, so only the option change can rebuild.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(result.current.index!.files.files).toEqual(['main']);

    rerender({ projectAttributes: new Map([['doctype', 'book']]) });

    await waitFor(() => expect(result.current.index!.files.files).toEqual(['main', 'c']));
    expect(mockGetContent.mock.calls.map((call) => call[1])).toContain('c');
  });

  test('keeps the index when the same render options come back in a new map', async () => {
    const { result, rerender } = renderHook(
      ({ projectAttributes }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', projectAttributes }),
      { initialProps: { projectAttributes: new Map([['doctype', 'book']]) } },
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const built = result.current.index;

    rerender({ projectAttributes: new Map([['doctype', 'book']]) });
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(result.current.index).toBe(built);
  });

  test('fetches every reachable file exactly once and never the unreachable one', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    // Give the debounced live-rebuild a chance to (wrongly) refetch.
    await new Promise((resolve) => setTimeout(resolve, 300));

    const fetchedIds = mockGetContent.mock.calls.map((call) => call[1]);
    expect(fetchedIds.toSorted()).toEqual(['a', 'b', 'main']); // bounded to reachable files
    expect(fetchedIds).not.toContain('c'); // unreachable file never read
    // Each reachable file read at most once (deduped against the cache).
    expect(new Set(fetchedIds).size).toBe(fetchedIds.length);
  });

  test('uses the open file live overlay instead of fetching it', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({
        projectId: 'p1',
        rootFileId: 'main',
        openFileId: 'main',
        liveContent: 'include::a.adoc[]\n',
      }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const fetchedIds = mockGetContent.mock.calls.map((call) => call[1]);
    expect(fetchedIds).not.toContain('main'); // root is the open file → served from the overlay
    expect(fetchedIds.toSorted()).toEqual(['a']); // only the included file is fetched
  });

  test('returns a null index when no root is configured (current-file-only fallback)', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: null }));
    await waitFor(() => expect(mockFetchTree).not.toHaveBeenCalled());
    expect(result.current.index).toBeNull();
    expect(mockGetContent).not.toHaveBeenCalled();
  });

  test('refresh() discards the cache and re-reads every reachable file (post-rename, no SSE)', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300)); // let the debounced rebuild settle
    const before = mockGetContent.mock.calls.length;
    expect(before).toBeGreaterThan(0);

    // A symbol rename rewrote files server-side without a file-tree event; refresh() must re-fetch.
    result.current.refresh();
    await waitFor(() => expect(mockGetContent.mock.calls.length).toBeGreaterThan(before));
    const refetched = mockGetContent.mock.calls.slice(before).map((call) => call[1]);
    expect(refetched.toSorted()).toEqual(['a', 'b', 'main']); // full reachable set re-read
  });

  test('exposes the cached file contents (path→content) via getFiles', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: 'include::a.adoc[]\n' }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(['a.adoc', 'gone.adoc'].map((path) => result.current.hasFile(path))).toEqual([true, false]);
    const files = result.current.getFiles();
    expect(files['main.adoc']).toBe('include::a.adoc[]\n'); // open file served from the live overlay
    expect(files['a.adoc']).toBe(CONTENT.a);
  });

  test('keeps the file switched away from available in getFiles (no transient gap on switch)', async () => {
    // The open file is served from the live overlay (and excluded from fetching), so when the
    // selection moves its content must be committed to the cache — otherwise the assembled
    // full-document outline would momentarily lose the (root) file and collapse for a frame.
    const { result, rerender } = renderHook(
      ({ openFileId, liveContent }: { openFileId: string; liveContent: string }) =>
        useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId, liveContent }),
      { initialProps: { openFileId: 'main', liveContent: CONTENT.main } },
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.getFiles()['main.adoc']).toBe(CONTENT.main);

    // Switch the open file to 'a': 'main' (the include root, previously overlay-served) must remain
    // immediately available rather than vanishing until the next rebuild re-fetches it.
    rerender({ openFileId: 'a', liveContent: CONTENT.a });
    expect(result.current.getFiles()['main.adoc']).toBe(CONTENT.main);
  });

  test('tolerates a content fetch that rejects (caches null, still builds an index)', async () => {
    // b.adoc errors; the include walk must not throw and the index still resolves a.adoc's anchor.
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      fileId === 'b' ? Promise.reject(new Error('boom')) : Promise.resolve(CONTENT[fileId] ?? ''),
    );
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.index!.resolveXref('anchor-a')).not.toBe('unresolved');
    // b failed to load, so its anchor is absent from the index.
    expect(result.current.index!.resolveXref('anchor-b')).toBe('unresolved');
  });

  test('still builds when the live overlay file is absent from the file-tree path map', async () => {
    // openFileId 'ghost' is not in TREE, so pathById has no entry → the getPath fallback returns null.
    const { result } = renderHook(() =>
      useProjectSymbolIndex({
        projectId: 'p1',
        rootFileId: 'ghost',
        openFileId: 'ghost',
        liveContent: 'include::a.adoc[]\n',
      }),
    );
    // The index still builds; ghost has no path entry, so the getPath fallback yields null.
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.getIndex()).toBe(result.current.index);
  });

  test('exposes pathOf via the built index: maps a known id and returns null for an unknown one', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.index!.pathOf('main')).toBe('main.adoc'); // id present in the path map
    expect(result.current.index!.pathOf('ghost')).toBeNull(); // unknown id → null fallback
  });

  test('resolves includes pointing at files absent from the tree to nothing (no crash)', async () => {
    // main now includes a path the file tree has no id for; the path→id lookup falls back to null.
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      fileId === 'main' ? Promise.resolve('include::missing.adoc[]\n') : Promise.resolve(CONTENT[fileId] ?? ''),
    );
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.index!.resolveXref('anchor-a')).toBe('unresolved'); // unresolved include ⇒ a.adoc absent
  });

  test('rebuilds and re-reads the affected file on a file-tree SSE event', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300)); // let the debounced rebuild settle
    const before = mockGetContent.mock.calls.length;

    // An SSE event for 'a' invalidates that file's cache + the tree, triggering a rebuild.
    const { onEvent } = latestSseHandlers();
    act(() => {
      onEvent({ fileNodeId: 'a' } as never);
    });
    await waitFor(() => expect(mockGetContent.mock.calls.length).toBeGreaterThan(before));
    const refetched = mockGetContent.mock.calls.slice(before).map((call) => call[1]);
    expect(refetched).toContain('a'); // the invalidated file is re-read
  });

  test('the first build announces the include contents it fetched', async () => {
    // The preview posts its render as soon as the panel opens, well before the include tree's contents
    // arrive — so the document it renders holds the open file alone and every include line comes back
    // as "Unresolved directive". The arrival has to be announced, or that notice stays on screen until
    // some unrelated signal (toggling included files, a keystroke) happens to re-post a render.
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );

    await waitFor(() => expect(result.current.reachableDocVersion).toBeGreaterThan(0));
    // What was announced is a snapshot that can actually resolve the includes.
    expect(Object.keys(result.current.getFiles())).toEqual(
      expect.arrayContaining(['main.adoc', 'a.adoc', 'b.adoc']),
    );
  });

  test('a rebuild that fetches nothing new stays quiet', async () => {
    // A build also runs shortly after every edit settles. Announcing an unchanged snapshot there would
    // re-post a render of the same document on every pause in typing.
    const { result, rerender } = renderHook(
      ({ live }: { live: string }) =>
        useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: live }),
      { initialProps: { live: CONTENT.main } },
    );
    await waitFor(() => expect(result.current.reachableDocVersion).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const settled = result.current.reachableDocVersion;

    rerender({ live: `${CONTENT.main}\nA new paragraph.\n` });
    await new Promise((resolve) => setTimeout(resolve, 400)); // past the debounced rebuild

    expect(result.current.reachableDocVersion).toBe(settled);
  });

  test('a content-changed frame for a reachable non-open file re-reads it and bumps reachableDocVersion', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300)); // let the debounced rebuild settle
    const before = mockGetContent.mock.calls.length;
    const v0 = result.current.reachableDocVersion;

    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'a' });
    });

    await waitFor(() => expect(result.current.reachableDocVersion).toBeGreaterThan(v0));
    const refetched = mockGetContent.mock.calls.slice(before).map((call) => call[1]);
    expect(refetched).toContain('a'); // the invalidated file is re-read via the live-aware endpoint
  });

  test('a content-changed frame for the open file is ignored (editor holds the live copy)', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'a', liveContent: CONTENT.a }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const before = mockGetContent.mock.calls.length;

    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'a' });
      await Promise.resolve();
    });
    expect(mockGetContent.mock.calls.length).toBe(before); // no re-fetch for the open file
  });

  test('a content-changed frame for a file outside the dependency graph is ignored', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const before = mockGetContent.mock.calls.length;

    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'c' }); // unreachable from main
      await Promise.resolve();
    });
    expect(mockGetContent.mock.calls.length).toBe(before); // 'c' is not a dependency — no rebuild
  });

  // ...but skipping the REBUILD must not also preserve the stale COPY. The fetcher never re-reads a
  // file already in the cache, so a frame dropped by the reachability filter used to strand that file's
  // pre-change text: once it re-entered the graph (an `ifdef::` gate flipping back, an include line
  // restored, or the root being retargeted) it was served from the stale copy until a refresh, an SSE
  // reconnect, or a file-tree event for that id happened to clear it.
  test('a frame for an unreachable file still invalidates its cached copy, so re-entering the graph re-reads it', async () => {
    const { result, rerender } = renderHook(
      ({ root }: { root: string }) =>
        useProjectSymbolIndex({ projectId: 'p1', rootFileId: root, openFileId: 'main', liveContent: CONTENT.main }),
      { initialProps: { root: 'main' } },
    );
    // Rooted at main, b.adoc is reachable and gets cached.
    await waitFor(() => expect(result.current.index!.resolveXref('anchor-b')).not.toBe('unresolved'));
    await new Promise((resolve) => setTimeout(resolve, 300));

    // Retarget to a.adoc, which includes nothing — b.adoc leaves the graph but stays in the cache.
    rerender({ root: 'a' });
    await waitFor(() => expect(result.current.index!.resolveXref('anchor-b')).toBe('unresolved'));

    // b.adoc changes while it is outside the graph: its anchor is renamed on the server.
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      Promise.resolve(fileId === 'b' ? '[[anchor-b-renamed]]\nText.\n' : (CONTENT[fileId] ?? '')),
    );
    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'b' });
      await Promise.resolve();
    });

    // b.adoc re-enters the graph. It must be re-read, not served from the pre-change copy.
    rerender({ root: 'main' });
    await waitFor(() => expect(result.current.index!.resolveXref('anchor-b-renamed')).not.toBe('unresolved'));
    expect(result.current.index!.resolveXref('anchor-b')).toBe('unresolved');
  });

  test('rebuilds against the new root when the rootFileId prop changes (host retargets the main file)', async () => {
    const { result, rerender } = renderHook(
      ({ root }: { root: string }) =>
        useProjectSymbolIndex({ projectId: 'p1', rootFileId: root, openFileId: 'a', liveContent: CONTENT.a }),
      { initialProps: { root: 'a' } },
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    // Rooted at 'a', b.adoc is unreachable, so its anchor does not resolve.
    expect(result.current.index!.resolveXref('anchor-b')).toBe('unresolved');

    // The host retargets the root to 'main' (which includes a + b) after a main-file change.
    rerender({ root: 'main' });
    await waitFor(() => expect(result.current.index!.resolveXref('anchor-b')).not.toBe('unresolved'));
  });

  test('a content-changed frame arriving before the first build resolves still invalidates + rebuilds', async () => {
    const firstContent = makeDeferred<string>();
    let served = false;
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => {
      if (!served) {
        served = true;
        return firstContent.promise;
      }
      return Promise.resolve(fileId === 'a' ? '[[anchor-a]]\n== Section A Edited\n' : (CONTENT[fileId] ?? ''));
    });

    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );
    await waitFor(() => expect(mockGetContent).toHaveBeenCalled());
    expect(result.current.index).toBeNull(); // initial build still in flight

    // A frame for 'a' arrives while the index is null — it must not be dropped.
    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'a' });
      firstContent.resolve(CONTENT.main);
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.index).not.toBeNull());
    await waitFor(() =>
      expect(mockGetContent.mock.calls.filter((call) => call[1] === 'a').length).toBeGreaterThan(0),
    );
  });

  test('coalesces a burst of content-changed frames for one file into a bounded recompute', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const v0 = result.current.reachableDocVersion;
    const before = mockGetContent.mock.calls.length;

    // A rapid burst of frames for the same file, all within one microtask batch. The final content
    // wins; the recompute must be bounded — NOT one fetch+rebuild per frame.
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      Promise.resolve(fileId === 'a' ? '[[anchor-a]]\n== Section A Final\n' : (CONTENT[fileId] ?? '')),
    );
    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      for (let index = 0; index < 6; index++) {
        onContentChanged({ type: 'content-changed', fileNodeId: 'a' });
      }
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(result.current.reachableDocVersion).toBeGreaterThan(v0));
    const aRefetches = mockGetContent.mock.calls.slice(before).filter((call) => call[1] === 'a').length;
    expect(aRefetches).toBeLessThanOrEqual(2); // coalesced, not 6
    expect(aRefetches).toBeGreaterThan(0); // but the change WAS picked up (converges on the final value)
  });

  test('keeps resolution bounded/safe when a content-changed rebuild hits a self-referential include', async () => {
    // A collaborator turns a.adoc into a self-include (a→a) and b already includes a (b→a→a…).
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => {
      if (fileId === 'a') return Promise.resolve('include::a.adoc[]\n[[anchor-a]]\nText.\n');
      return Promise.resolve(CONTENT[fileId] ?? '');
    });
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: CONTENT.main }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());

    const before = mockGetContent.mock.calls.length;
    const { onContentChanged } = latestSseHandlers();
    await act(async () => {
      onContentChanged({ type: 'content-changed', fileNodeId: 'a' });
      await Promise.resolve();
    });

    // The cycle-guarded walk terminates: the rebuild completes with an index and does not fetch 'a'
    // unboundedly (each file is read at most a small, bounded number of times).
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const aRefetches = mockGetContent.mock.calls.slice(before).filter((call) => call[1] === 'a').length;
    expect(aRefetches).toBeLessThanOrEqual(2);
    expect(result.current.index!.resolveXref('anchor-a')).not.toBe('unresolved'); // still resolves safely
  });

  test.each(['onTreeChanged', 'onAgentFileChanged'] as const)('reads everything again on %s', async (signal) => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300)); // let the debounced rebuild settle
    const before = mockGetContent.mock.calls.length;

    // Each of them may hide any number of changes, so the tree and the full reachable set are read again.
    const handlers = latestSseHandlers();
    act(() => {
      handlers[signal]();
    });
    await waitFor(() => expect(mockGetContent.mock.calls.length).toBeGreaterThan(before));
    const refetched = mockGetContent.mock.calls.slice(before).map((call) => call[1]);
    expect(refetched.toSorted()).toEqual(['a', 'b', 'main']); // full reachable set re-read
  });

  test('a build for another main file, superseded while its tree fetch is in flight, aborts without setting an index', async () => {
    const first = makeDeferred<typeof TREE>();
    const second = makeDeferred<typeof TREE>();
    mockFetchTree
      .mockReturnValueOnce(first.promise as never)
      .mockReturnValueOnce(second.promise as never);

    const { result, rerender } = renderHook(({ root }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: root }), { initialProps: { root: 'b' } });
    // Build #1 is parked awaiting the tree. Another main file starts build #2.
    rerender({ root: 'main' });
    // Resolve build #2 first so it completes and produces the index.
    await act(async () => {
      second.resolve(TREE);
      await second.promise;
    });
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const built = result.current.index;

    // Now let the stale build #1 resume: it was given up, so it must not overwrite the index.
    await act(async () => {
      first.resolve(TREE);
      await first.promise;
    });
    expect(result.current.index).toBe(built); // unchanged by the superseded build
  });

  test('knows what the book sets above a line of the open file', async () => {
    // main.adoc defines :productName: before including child.adoc, which references {productName}.
    // The open file is the child; it must inherit productName from the parent.
    const tree = {
      ...TREE,
      children: [
        { id: 'main', name: 'main.adoc', type: 'file', path: 'main.adoc', parentId: 'root', children: [] },
        { id: 'child', name: 'child.adoc', type: 'file', path: 'child.adoc', parentId: 'root', children: [] },
      ],
    };
    mockFetchTree.mockResolvedValue(tree as never);
    const content: Record<string, string> = {
      main: ':productName: Acme\ninclude::child.adoc[]\n',
      child: ':edition: Pro\nSee {productName} {edition}.\n',
    };
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      Promise.resolve(content[fileId] ?? ''),
    );

    const { result } = renderHook(() =>
      useProjectSymbolIndex({
        projectId: 'p1',
        rootFileId: 'main',
        openFileId: 'child',
        liveContent: content.child, // the open file is served from the live overlay (as in the app)
      }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());

    const { book, names } = result.current.index!;
    const valueOf = (name: string) => valueAt(book, { file: 'child', content: content.child }, 2, name);
    expect(valueOf('productname')).toBe('Acme'); // inherited from the parent
    expect(valueOf('edition')).toBe('Pro'); // the child's own definition
    expect(valueOf('mystery')).toBeNull();
    expect([...names].toSorted()).toEqual(['edition', 'productname']);
  });

  test('a build for another main file, superseded while content fetches are in flight, aborts without setting an index', async () => {
    const firstContent = makeDeferred<string>();
    let resumedSecond = false;
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => {
      // The very first content fetch is parked; everything afterwards resolves normally.
      if (!resumedSecond) {
        resumedSecond = true;
        return firstContent.promise;
      }
      return Promise.resolve(CONTENT[fileId] ?? '');
    });

    const { result, rerender } = renderHook(({ root }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: root }), { initialProps: { root: 'b' } });
    // Build #1's tree resolves (default mock), then it parks on the first content fetch.
    await waitFor(() => expect(mockGetContent).toHaveBeenCalled());
    // Another main file supersedes build #1 mid-fetch and runs build #2 to completion.
    rerender({ root: 'main' });
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const built = result.current.index;

    // Resume the stale content fetch; build #1 was given up.
    await act(async () => {
      firstContent.resolve(CONTENT.main);
      await firstContent.promise;
    });
    expect(result.current.index).toBe(built); // superseded build left the index untouched
  });
});

describe('useProjectSymbolIndex — loading the whole document for an export', () => {
  test('resolves only once every included file has arrived, even while the first build is still fetching', async () => {
    const slowA = makeDeferred<string>();
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      fileId === 'a' ? slowA.promise : Promise.resolve(CONTENT[fileId] ?? ''),
    );
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(mockGetContent.mock.calls.map((call) => call[1])).toContain('a'));

    let settled = false;
    let loading: Promise<DocumentLoad> = Promise.resolve({ unreadable: [], fileListRead: true, filePaths: new Map() });
    act(() => {
      loading = result.current.loadDocument().then((load) => {
        settled = true;
        return load;
      });
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(settled).toBe(false);

    slowA.resolve(CONTENT.a);
    const load = await act(() => loading);
    expect(load).toMatchObject({ unreadable: [], fileListRead: true });
    expect([...load.filePaths.values()].toSorted()).toEqual(['a.adoc', 'b.adoc', 'c.adoc', 'main.adoc']);
    expect(Object.keys(result.current.getFiles()).toSorted()).toEqual(['a.adoc', 'b.adoc', 'main.adoc']);
  });

  test('waits for a build that starts after it asked, and goes on with that of another main file', async () => {
    const parked = makeDeferred<string>();
    const { result, rerender } = renderHook(({ root }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: root }), { initialProps: { root: 'b' } });
    await waitFor(() => expect(result.current.index).not.toBeNull());
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => (fileId === 'a' ? parked.promise : Promise.resolve(CONTENT[fileId] ?? '')));
    act(() => latestSseHandlers().onTreeChanged());
    const loading = result.current.loadDocument();
    await waitFor(() => expect(mockGetContent.mock.calls.filter((call) => call[1] === 'a')).toHaveLength(2));

    mockGetContent.mockImplementation((_projectId: string, fileId: string) => Promise.resolve(CONTENT[fileId] ?? ''));
    rerender({ root: 'main' });

    expect(await act(() => loading)).toEqual({ unreadable: [], fileListRead: true, filePaths: expect.any(Map) });
    expect(result.current.index!.files.files).toEqual(['main', 'a', 'b']);
  });

  test('says so when the index can not be made, instead of passing what is there as loaded', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const failing = jest.spyOn(symbolIndex, 'projectSymbolIndexInSteps').mockImplementation(() => {
      throw new Error('boom');
    });
    expect(await act(() => result.current.loadDocument())).toMatchObject({ incomplete: true });
    failing.mockRestore();
    expect(await act(() => result.current.loadDocument())).toEqual({ unreadable: [], fileListRead: true, filePaths: expect.any(Map) });
  });

  test('says so when the page is closed meanwhile', async () => {
    const { result, unmount } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    mockGetContent.mockReturnValue(new Promise(() => undefined));
    act(() => latestSseHandlers().onTreeChanged());
    const loading = result.current.loadDocument();
    unmount();
    expect(await loading).toMatchObject({ incomplete: true });
  });

  test('fetches what only the PDF includes, also where a file of the page could not be read', async () => {
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => {
      if (fileId === 'b') return Promise.reject(new Error('boom'));
      return Promise.resolve(fileId === 'main' ? `${CONTENT.main}\nifdef::backend-pdf[]\ninclude::c.adoc[]\nendif::[]\n` : (CONTENT[fileId] ?? ''));
    });
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(mockGetContent.mock.calls.map((call) => call[1]).slice(0, 4)).toEqual(['main', 'a', 'b', 'c']);
    expect(result.current.index!.files.files).toEqual(['main', 'a', 'b', 'c']);
  });

  test('names the included files whose content could not be read', async () => {
    mockGetContent.mockImplementation((_projectId: string, fileId: string) =>
      fileId === 'b' ? Promise.reject(new Error('boom')) : Promise.resolve(CONTENT[fileId] ?? ''),
    );
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const load = await act(() => result.current.loadDocument());
    expect(load.unreadable).toEqual(['b.adoc']);
  });

  test('tries again a file whose earlier read failed', async () => {
    let failedOnce = false;
    mockGetContent.mockImplementation((_projectId: string, fileId: string) => {
      if (fileId === 'b' && !failedOnce) {
        failedOnce = true;
        return Promise.reject(new Error('boom'));
      }
      return Promise.resolve(CONTENT[fileId] ?? '');
    });
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await waitFor(() => expect(result.current.index).not.toBeNull());
    expect(result.current.getFiles()['b.adoc']).toBeUndefined();

    const load = await act(() => result.current.loadDocument());
    expect(load.unreadable).toEqual([]);
    expect(result.current.getFiles()['b.adoc']).toBe(CONTENT.b);
  });

  test('reads an open included file whose editor has not produced its text yet', async () => {
    const { result } = renderHook(() =>
      useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'a', liveContent: null }),
    );
    await waitFor(() => expect(result.current.index).not.toBeNull());
    const load = await act(() => result.current.loadDocument());
    expect(load.unreadable).toEqual([]);
    expect(result.current.getFiles()['a.adoc']).toBe(CONTENT.a);
  });

  test('says so when the project file list itself could not be read', async () => {
    mockFetchTree.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    const load = await act(() => result.current.loadDocument());
    expect(load.fileListRead).toBe(false);
  });
});

const statusError = (status: number): Error => Object.assign(new Error('no'), { status });
const readsOf = (id: string): number => mockGetContent.mock.calls.filter((call) => call[1] === id).length;
const pass = (ms: number): Promise<void> => act(() => jest.advanceTimersByTimeAsync(ms));

/** A page that has loaded everything. */
async function openPage() {
  const page = renderHook(({ live }: { live: string }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: live }), { initialProps: { live: CONTENT.main } });
  await pass(2000);
  expect(page.result.current.index).not.toBeNull();
  return page;
}

describe('useProjectSymbolIndex — a server that does not answer', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('keeps the older text of a file until a newer one is here, and asks again after half a minute', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(500));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(1000);
    expect(readsOf('a')).toBe(2);
    expect(result.current.getFiles()['a.adoc']).toBe(CONTENT.a);

    mockGetContent.mockResolvedValue('[[newer]]Text');
    await pass(28_000);
    expect(readsOf('a')).toBe(2);
    await pass(3000);
    expect(readsOf('a')).toBe(3);
    expect(result.current.index!.resolveXref('newer')).not.toBe('unresolved');
  });

  test('gives up a load that never answers after 20 seconds, and an export says what is missing', async () => {
    const { result } = await openPage();
    mockGetContent.mockReturnValue(new Promise(() => undefined));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(1000);
    let load: DocumentLoad | null = null;
    void result.current.loadDocument().then((loaded) => {
      load = loaded;
    });
    await pass(18_000);
    expect(load).toBeNull();
    await pass(23_000);
    expect(load).toEqual({ unreadable: ['a.adoc'], fileListRead: true, filePaths: expect.any(Map) });
  });

  test('asks for nothing while the stream is down, and for everything once it is back', async () => {
    await openPage();
    const { onReconnect, onConnected } = latestSseHandlers();
    const before = mockGetContent.mock.calls.length;
    for (let tries = 0; tries < 5; tries++) {
      act(onReconnect);
      await pass(3000);
    }
    expect(mockGetContent.mock.calls).toHaveLength(before);
    act(onConnected);
    await pass(1000);
    expect(mockGetContent.mock.calls.slice(before).map((call) => call[1]).toSorted()).toEqual(['a', 'b']);
  });

  test('reads no text twice when the stream opens before one has arrived', async () => {
    renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    act(latestSseHandlers().onConnected);
    await pass(5000);
    expect([readsOf('main'), readsOf('a'), readsOf('b')]).toEqual([1, 1, 1]);
    expect(mockFetchTree).toHaveBeenCalledTimes(2);
  });

  test('shows what it has before the stream opens, and reads it once more then', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await pass(400);
    expect(result.current.getFiles()['a.adoc']).toBe(CONTENT.a);
    mockGetContent.mockImplementation((_, id) => Promise.resolve(id === 'a' ? '[[newer]]Text' : CONTENT[id]));
    await pass(450);
    act(latestSseHandlers().onConnected);
    await pass(5000);
    expect([readsOf('main'), readsOf('a'), readsOf('b')]).toEqual([2, 2, 2]);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('reads again what somebody can have changed before the stream opened for the first time', async () => {
    const { result } = await openPage();
    mockGetContent.mockResolvedValue('[[newer]]Text');
    act(latestSseHandlers().onConnected);
    await pass(1000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('reads again what was read while the stream was down', async () => {
    const { result } = await openPage();
    act(latestSseHandlers().onReconnect);
    act(() => latestSseHandlers().onEvent({ fileNodeId: 'c' } as never));
    await pass(1000);
    expect(readsOf('a')).toBe(2);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    act(latestSseHandlers().onConnected);
    await pass(500);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test.each(['onTreeChanged', 'onAgentFileChanged'] as const)('finds the files that came at once with others (%s)', async (told) => {
    const { result } = await openPage();
    mockFetchTree.mockResolvedValue({ ...TREE, children: [...TREE.children, { id: 'new', name: 'new.adoc', type: 'file', path: 'new.adoc', parentId: 'root', children: [] }] } as never);
    act(latestSseHandlers()[told]);
    await pass(1000);
    expect(result.current.index!.pathOf('new')).toBe('new.adoc');
  });

  test('reads the list of files again when it changed while it was loading', async () => {
    const { result } = await openPage();
    const first = makeDeferred<typeof TREE>();
    mockFetchTree.mockReturnValueOnce(first.promise as never);
    act(latestSseHandlers().onTreeChanged);
    await pass(500);
    act(() => latestSseHandlers().onEvent({ fileNodeId: 'c' } as never));
    await pass(5);
    mockFetchTree.mockResolvedValue({ ...TREE, children: TREE.children.map((child) => (child.id === 'a' ? { ...child, path: 'moved.adoc' } : child)) } as never);
    first.resolve(TREE);
    await pass(3000);
    expect(result.current.index!.pathOf('a')).toBe('moved.adoc');
  });

  test('ends the requests of a run that is given up', async () => {
    const page = renderHook(({ root }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: root }), { initialProps: { root: 'main' } });
    mockGetContent.mockReturnValue(new Promise(() => undefined));
    await pass(100);
    const signals = [mockFetchTree.mock.calls[0][1], mockGetContent.mock.calls[0][2]];
    expect(signals.map((signal) => signal?.aborted)).toEqual([false, false]);
    page.rerender({ root: 'c' });
    await pass(100);
    expect(mockGetContent.mock.calls[0][2]?.aborted).toBe(true);
  });

  test('asks again for a file whose time came while the index was made', async () => {
    const { result, rerender } = await openPage();
    mockGetContent.mockRejectedValue(statusError(500));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(400);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    await pass(29_585);
    const make = symbolIndex.projectSymbolIndexInSteps;
    const slow = jest.spyOn(symbolIndex, 'projectSymbolIndexInSteps').mockImplementationOnce((...inputs) => {
      jest.setSystemTime(Date.now() + 600);
      return make(...inputs);
    });
    rerender({ live: `${CONTENT.main}x` });
    await pass(2000);
    slow.mockRestore();
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('reads after a rename also what failed shortly before', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(500));
    mockFetchTree.mockRejectedValue(statusError(500));
    act(latestSseHandlers().onTreeChanged);
    await pass(1000);
    mockGetContent.mockResolvedValue('[[renamed]]Text');
    mockFetchTree.mockResolvedValue(TREE as never);
    let load: DocumentLoad | null = null;
    void result.current.refresh().then((loaded) => {
      load = loaded;
    });
    await pass(100);
    expect(result.current.getFiles()['a.adoc']).toBe('[[renamed]]Text');
    expect(load).toEqual({ unreadable: [], fileListRead: true, filePaths: expect.any(Map) });
  });

  test('keeps an export and the own typing waiting for 20 seconds, however many files are silent', async () => {
    const ids = Array.from({ length: 200 }, (_, index) => `f${index}`);
    const main = ids.map((id) => `include::${id}.adoc[]\n\n`).join('');
    mockFetchTree.mockResolvedValue({ ...TREE, children: ['main', ...ids].map((id) => ({ id, name: `${id}.adoc`, type: 'file', path: `${id}.adoc`, parentId: 'root', children: [] })) } as never);
    mockGetContent.mockImplementation((_, id) => Promise.resolve(id === 'main' ? main : `[[of-${id}]]\n`));
    const { result, rerender } = renderHook(({ live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: live }), { initialProps: { live: main } });
    await pass(2000);
    mockGetContent.mockReturnValue(new Promise(() => undefined));
    act(latestSseHandlers().onTreeChanged);
    let load: DocumentLoad | null = null;
    void result.current.loadDocument().then((loaded) => {
      load = loaded;
    });
    rerender({ live: `${main}\n[[typed]]\nText.\n` });
    await pass(20_500);
    expect(load).toEqual({ unreadable: ids.map((id) => `${id}.adoc`), fileListRead: true, filePaths: expect.any(Map) });
    expect(result.current.index!.resolveXref('typed')).not.toBe('unresolved');
  }, 60_000);

  test('does not ask with each pause of an edit for what has failed', async () => {
    const { rerender } = await openPage();
    mockGetContent.mockRejectedValue(statusError(503));
    act(latestSseHandlers().onTreeChanged);
    for (let key = 0; key < 100; key++) {
      rerender({ live: `${CONTENT.main}${key}` });
      await pass(300);
    }
    expect([readsOf('a'), readsOf('b')]).toEqual([2, 2]);
  });

  test('makes an index each second while somebody types without a pause, and one right after', async () => {
    const { result, rerender } = await openPage();
    const built = new Set([result.current.index]);
    for (let key = 0; key < 30; key++) {
      rerender({ live: `${CONTENT.main}${key}` });
      await pass(100);
      built.add(result.current.index);
    }
    expect(built.size).toBeGreaterThanOrEqual(3);
    expect(built.size).toBeLessThanOrEqual(4);
    await pass(300);
    expect(result.current.index!.getContent('main')).toBe(`${CONTENT.main}29`);
  });

  test('reads only the lines around a change again, and none where nothing has changed', async () => {
    const { result, rerender } = await openPage();
    const long = `${CONTENT.main}\n${'Text.\n\n'.repeat(2000)}`;
    rerender({ live: long });
    await pass(1000);
    const linesRead = (): number => result.current.index!.book.indexed.linesRead;
    expect(linesRead()).toBeGreaterThan(4000);
    const { indexed } = result.current.index!.book;
    act(() => latestSseHandlers().onTreeChanged());
    await pass(1000);
    expect(result.current.index!.book.indexed).toBe(indexed);
    rerender({ live: long.replace('Text.', 'More text.') });
    await pass(1000);
    expect(linesRead()).toBeLessThan(300);
  });

  test('has one text of each file in an index, whatever is typed while it is made and shown', async () => {
    const { result, rerender } = await openPage();
    const make = symbolIndex.projectSymbolIndexInSteps;
    const slow = jest.spyOn(symbolIndex, 'projectSymbolIndexInSteps').mockImplementationOnce(function* (...inputs) {
      const index = yield* make(...inputs);
      jest.advanceTimersByTime(20);
      rerender({ live: '== Third' });
      yield;
      return index;
    });
    rerender({ live: '== Second' });
    await pass(300);
    slow.mockRestore();
    expect(result.current.index!.getContent('main')).toBe('== Second');
    expect(result.current.index!.symbols.map(({ name }) => name)).toEqual(['_second']);
    await pass(300);
    expect(result.current.index!.symbols.map(({ name }) => name)).toEqual(['_third']);
  });

  test.each([
    ['the names of the book', false],
    ['the lines of the open file', true],
  ])('gives up an index for another main file while it finds %s', async (_what, isOpenRead) => {
    const make = symbolIndex.projectSymbolIndexInSteps;
    const roots: string[] = [];
    const page = { isWaiting: true };
    let now = 0;
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => (now += 20));
    const slow = jest.spyOn(symbolIndex, 'projectSymbolIndexInSteps').mockImplementation(function* (...inputs) {
      const index = yield* make(...inputs);
      roots.push(inputs[0].rootFileId);
      if (inputs[0].rootFileId !== 'main') return index;
      jest.spyOn(index.book, 'linesInSteps').mockImplementation(function* () {
        while (page.isWaiting) yield;
        return NOTHING_READ;
      });
      while (page.isWaiting && !isOpenRead) yield;
      return index;
    });
    const { result, rerender } = renderHook(
      ({ root }: { root: string }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: root, openFileId: 'a', liveContent: '== Open' }),
      { initialProps: { root: 'main' } },
    );
    for (let step = 0; step < 100 && roots.length === 0; step++) await act(() => jest.advanceTimersToNextTimerAsync());
    await act(() => jest.advanceTimersToNextTimerAsync(5));
    expect(roots).toEqual(['main']);
    rerender({ root: 'b' });
    page.isWaiting = false;
    clock.mockRestore();
    const seen = new Set<string>();
    for (let time = 0; time < 20; time++) {
      await pass(100);
      if (result.current.index) seen.add(result.current.index.book.root);
    }
    slow.mockRestore();
    expect([...seen]).toEqual(['b']);
  });

  test('takes the main file for the open one where none is open', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }));
    await pass(2000);
    expect(result.current.index!.activeFileId).toBe('main');
  });

  test('knows at once which file is open', async () => {
    const { result, rerender } = renderHook(({ open }: { open: string }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: '' }), { initialProps: { open: 'main' } });
    await pass(2000);
    const { index } = result.current;
    rerender({ open: 'a' });
    expect(result.current.index).toBe(index);
    expect(index!.activeFileId).toBe('a');
  });

  test('takes a file one may not see any more for one that is not there', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(403));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(1000);
    expect(result.current.getFiles()['a.adoc']).toBeUndefined();
    await pass(60_000);
    expect(readsOf('a')).toBe(2);
  });

  test('keeps all texts of somebody who is signed out, and finds by itself that one has signed in again', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(401));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(120_000);
    // The first, and one trial in half a minute.
    expect(readsOf('a')).toBeGreaterThanOrEqual(5);
    expect(readsOf('a')).toBeLessThanOrEqual(6);
    expect(result.current.getFiles()['a.adoc']).toBe(CONTENT.a);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    await pass(31_000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('makes no trial by itself while nobody sees the page, and one as soon as somebody does', async () => {
    const { result } = await openPage();
    const visibility = jest.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const show = (state: DocumentVisibilityState) => {
      visibility.mockReturnValue(state);
      act(() => void document.dispatchEvent(new Event('visibilitychange')));
    };
    mockGetContent.mockRejectedValue(statusError(401));
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(120_000);
    show('hidden');
    await pass(1000);
    expect(readsOf('a')).toBe(2);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    show('visible');
    await pass(1000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
    // Nothing waits any more, so nothing is made anew.
    const built = result.current.index;
    show('visible');
    await pass(2000);
    expect(result.current.index).toBe(built);
    visibility.mockRestore();
  });

  test.each([403, 404])('reads the texts others change also while the list of files is kept back (%i)', async (status) => {
    const { result } = await openPage();
    mockFetchTree.mockRejectedValue(statusError(status));
    act(latestSseHandlers().onTreeChanged);
    await pass(1000);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(500);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
    expect(result.current.index!.pathOf('a')).toBe('a.adoc');
  });

  test('reads the texts again after one has signed in without access to the list of files', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(401));
    mockFetchTree.mockRejectedValue(statusError(401));
    act(latestSseHandlers().onTreeChanged);
    await pass(1000);
    mockFetchTree.mockRejectedValue(statusError(403));
    mockGetContent.mockResolvedValue('[[newer]]Text');
    await pass(31_000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('reads again with the first notice after somebody has signed in once more', async () => {
    const { result } = await openPage();
    const { onContentChanged } = latestSseHandlers();
    const notice = () => act(() => onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    mockGetContent.mockRejectedValue(statusError(401));
    notice();
    await pass(1000);
    // One trial in half a minute, however many notices come.
    for (let second = 0; second < 60; second++) {
      notice();
      await pass(1000);
    }
    expect(readsOf('a')).toBeGreaterThanOrEqual(3);
    expect(readsOf('a')).toBeLessThanOrEqual(4);
    mockGetContent.mockImplementation((_, id) => Promise.resolve(id === 'a' ? '[[newer]]Text' : ''));
    notice();
    await pass(31_000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('sends one request while signed out for an export or after a rename, and tells what could not be read', async () => {
    const { result } = await openPage();
    mockGetContent.mockRejectedValue(statusError(401));
    mockFetchTree.mockRejectedValue(statusError(401));
    act(latestSseHandlers().onTreeChanged);
    await pass(1000);
    const requests = () => mockGetContent.mock.calls.length + mockFetchTree.mock.calls.length;
    for (const wait of [result.current.loadDocument, result.current.refresh]) {
      const before = requests();
      let load: DocumentLoad | null = null;
      void wait().then((loaded) => {
        load = loaded;
      });
      await pass(1000);
      expect(load).toEqual({ unreadable: ['a.adoc', 'b.adoc'], fileListRead: false, filePaths: expect.any(Map) });
      expect(requests()).toBe(before + 1);
    }
    mockFetchTree.mockResolvedValue(TREE as never);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    let load: DocumentLoad | null = null;
    void result.current.loadDocument().then((loaded) => {
      load = loaded;
    });
    await pass(1000);
    expect(load).toEqual({ unreadable: [], fileListRead: true, filePaths: expect.any(Map) });
    expect([result.current.getFiles()['a.adoc'], result.current.getFiles()['b.adoc']]).toEqual(['[[newer]]Text', '[[newer]]Text']);
  });

  test('keeps the file tree it has when a newer one can not be read', async () => {
    const { result } = await openPage();
    mockFetchTree.mockRejectedValue(statusError(404));
    act(latestSseHandlers().onTreeChanged);
    await pass(1000);
    expect(result.current.index!.pathOf('a')).toBe('a.adoc');
  });

  test('finds a file at its new path', async () => {
    const { result } = await openPage();
    const { reachableDocVersion } = result.current;
    mockFetchTree.mockResolvedValue({ ...TREE, children: TREE.children.map((child) => (child.id === 'a' ? { ...child, path: 'moved.adoc' } : child)) } as never);
    act(() => latestSseHandlers().onEvent({ fileNodeId: 'a' } as never));
    await pass(1000);
    expect(result.current.index!.pathOf('a')).toBe('moved.adoc');
    expect(result.current.reachableDocVersion).toBeGreaterThan(reachableDocVersion);
  });

  test('asks again for a file that has changed while it was loading', async () => {
    const { result } = await openPage();
    const first = makeDeferred<string>();
    mockGetContent.mockReturnValueOnce(first.promise);
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(500);
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    mockGetContent.mockResolvedValue('[[last]]');
    first.resolve('[[first]]');
    await pass(2000);
    expect(result.current.getFiles()['a.adoc']).toBe('[[last]]');
  });

  test('asks again for a file that has changed while it was loading for the first time', async () => {
    const { result, rerender } = await openPage();
    const first = makeDeferred<string>();
    mockGetContent.mockReturnValueOnce(first.promise);
    rerender({ live: `${CONTENT.main}\ninclude::c.adoc[]\n` });
    await pass(500);
    // No index has the file yet.
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'c' }));
    mockGetContent.mockResolvedValue('[[last]]');
    first.resolve('[[first]]');
    await pass(2000);
    expect(result.current.getFiles()['c.adoc']).toBe('[[last]]');
  });

  test('reads a file again that was left before its editor had a text', async () => {
    const page = renderHook(({ open }: { open: string }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: null }), { initialProps: { open: 'a' } });
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBeUndefined();
    page.rerender({ open: 'c' });
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe(CONTENT.a);
  });

  test('hears of a change to the open file while its editor has no text yet', async () => {
    const page = renderHook(({ open }: { open: string }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: null }), { initialProps: { open: 'c' } });
    await pass(1000);
    page.rerender({ open: 'a' });
    await pass(1000);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    void page.result.current.loadDocument();
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('announces a change to the open file while its editor has no text yet, also when nobody exports', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'a', liveContent: null }));
    await pass(1000);
    const { reachableDocVersion } = result.current;
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    await pass(1000);
    expect(result.current.reachableDocVersion).toBeGreaterThan(reachableDocVersion);
  });

  test('reads a file again that its editor left without showing the last change', async () => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'a', live: CONTENT.a } });
    await pass(1000);
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    mockGetContent.mockResolvedValue('[[newer]]Text');
    page.rerender({ open: 'c', live: CONTENT.c });
    expect(page.result.current.getFiles()['a.adoc']).toBe(CONTENT.a);
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('keeps the text of an editor that has shown more since the last notice', async () => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'a', live: CONTENT.a } });
    await pass(1000);
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    page.rerender({ open: 'a', live: '[[typed]]' });
    page.rerender({ open: 'c', live: CONTENT.c });
    await pass(1000);
    expect([page.result.current.getFiles()['a.adoc'], readsOf('a')]).toEqual(['[[typed]]', 0]);
  });

  test('keeps the text of an editor whose own typing was the last change, also while the server has an older one', async () => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'c', live: CONTENT.c as string | null } });
    await pass(1000);
    const { onContentChanged } = latestSseHandlers();
    const notice = () => act(() => onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    const before = readsOf('a');
    page.rerender({ open: 'a', live: null });
    page.rerender({ open: 'a', live: CONTENT.a });
    for (const live of ['[[typed]]', '[[typed-more]]']) {
      page.rerender({ open: 'a', live });
      await pass(500);
      notice();
    }
    page.rerender({ open: 'c', live: CONTENT.c });
    await pass(1000);
    expect([page.result.current.getFiles()['a.adoc'], readsOf('a')]).toEqual(['[[typed-more]]', before]);
    // The server has caught up, or somebody else has changed it.
    mockGetContent.mockResolvedValue('[[saved]]');
    notice();
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe('[[saved]]');
  });

  test('reads a file again whose editor has shown nothing but its first text, and only that one', async () => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'c', live: CONTENT.c as string | null } });
    await pass(1000);
    page.rerender({ open: 'a', live: null });
    page.rerender({ open: 'a', live: 'same' });
    act(() => latestSseHandlers().onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    const before = [readsOf('a'), readsOf('b')];
    page.rerender({ open: 'b', live: 'same' });
    page.rerender({ open: 'c', live: CONTENT.c });
    await pass(1000);
    expect([readsOf('a'), readsOf('b')]).toEqual([before[0] + 1, before[1]]);
  });

  test('reads a file again when a change came after the own typing that its editor has not shown', async () => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'a', live: CONTENT.a } });
    await pass(1000);
    const { onContentChanged } = latestSseHandlers();
    page.rerender({ open: 'a', live: '[[typed]]' });
    act(() => onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    act(() => onContentChanged({ type: 'content-changed', fileNodeId: 'a' }));
    mockGetContent.mockResolvedValue('[[newer]]Text');
    page.rerender({ open: 'c', live: CONTENT.c });
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test.each(['onTreeChanged', 'onReconnect'] as const)('reads a file again whose editor has shown nothing new since any may have changed (%s)', async (told) => {
    const page = renderHook(({ open, live }) => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: open, liveContent: live }), { initialProps: { open: 'a', live: CONTENT.a } });
    await pass(1000);
    act(latestSseHandlers()[told]);
    mockGetContent.mockResolvedValue('[[newer]]Text');
    page.rerender({ open: 'c', live: CONTENT.c });
    await pass(1000);
    expect(page.result.current.getFiles()['a.adoc']).toBe('[[newer]]Text');
  });

  test('shows what the others have become while some never answer', async () => {
    const ids = Array.from({ length: 40 }, (_, index) => `f${index}`);
    mockFetchTree.mockResolvedValue({ ...TREE, children: ['main', ...ids].map((id) => ({ id, name: `${id}.adoc`, type: 'file', path: `${id}.adoc`, parentId: 'root', children: [] })) } as never);
    const main = ids.map((id) => `include::${id}.adoc[]\n\n`).join('');
    mockGetContent.mockImplementation((_, id) => Promise.resolve(id === 'main' ? main : 'old'));
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main', openFileId: 'main', liveContent: main }));
    await pass(2000);
    mockGetContent.mockImplementation((_, id) => (ids.indexOf(id) < 6 ? new Promise(() => undefined) : new Promise((resolve) => { setTimeout(() => resolve('new'), 100); })));
    act(latestSseHandlers().onTreeChanged);
    await pass(12_000);
    expect(Object.values(result.current.getFiles()).filter((text) => text === 'new')).toHaveLength(34);
  });

  test('makes an index in a page that is mounted twice, as in development', async () => {
    const { result } = renderHook(() => useProjectSymbolIndex({ projectId: 'p1', rootFileId: 'main' }), { wrapper: StrictMode });
    await pass(1000);
    expect(result.current.index).not.toBeNull();
    let isRefreshed = false;
    void result.current.refresh().then(() => {
      isRefreshed = true;
    });
    await pass(1000);
    expect(isRefreshed).toBe(true);
  });
});
