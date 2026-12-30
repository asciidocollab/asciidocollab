'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ContentChangedEventDto, FileTreeEventDto } from '@asciidocollab/shared';
import {
  KnownFiles,
  makeIncludeResolver,
  projectSymbolIndexInSteps,
  type ProjectSymbolIndex,
} from '@/lib/codemirror/asciidoc-symbol-index';
import { Access, Fetched, type Loaded } from '@/lib/codemirror/fetched';
import { buildFilePathIndex, type FilePathIndex } from '@/lib/codemirror/file-path-index';
import { fetchReachableContent } from '@/lib/codemirror/include-tree-fetcher';
import { IndexRuns } from '@/lib/codemirror/index-runs';
import { renderGatingAttributes } from '@asciidocollab/asciidoc-core';
import { RENDER_INTRINSIC_ATTRIBUTES, PDF_RENDER_INTRINSIC_ATTRIBUTES } from '@/lib/asciidoc/render-intrinsics';
import { withPauses } from '@/lib/steps';
import { getDocumentContent } from '@/lib/api/file-content';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';

/** Shared, stable empty scope returned before the index has built (avoids a new identity per call). */
const EMPTY_RESOLVED_SCOPE: ReadonlyMap<string, string> = new Map();

/** No paths, as long as the project's file tree is not known. */
const NO_PATHS: FilePathIndex = { pathById: new Map(), idByPath: new Map() };

/** Before the page is there it makes no index. */
const NO_RUNS = new IndexRuns(() => Promise.resolve());
NO_RUNS.close();

/**
 * Tells what an error of the API means for whoever asked.
 *
 * @param error - What the request threw.
 * @param noAccess - What it means that there is no such thing, or not for this person.
 */
function failureOf(error: unknown, noAccess: 'none' | 'withheld'): Loaded<never> {
  const status = error instanceof Error && 'status' in error ? error.status : null;
  if (status === 401) return { kind: 'refused' };
  return { kind: status === 403 || status === 404 ? noAccess : 'failed' };
}

/** Whether two trees have the same files at the same paths. */
const isSameTree = (one: FilePathIndex | null, other: FilePathIndex): boolean =>
  one !== null && one.pathById.size === other.pathById.size && [...other.pathById].every(([id, path]) => one.pathById.get(id) === path);

/** What the page knows of a project's files. */
function fetchedFrom(projectId: string): { readonly texts: Fetched<string>; readonly trees: Fetched<FilePathIndex> } {
  const access = new Access();
  const texts = new Fetched<string>((id, signal) =>
    getDocumentContent(projectId, id, signal).then((value): Loaded<string> => ({ kind: 'here', value }), (error: unknown) => failureOf(error, 'none')), access);
  const trees = new Fetched<FilePathIndex>((id, signal) =>
    fetchProjectFileTree(id, signal).then((tree): Loaded<FilePathIndex> => {
      const paths = buildFilePathIndex(tree);
      const before = trees.get(id);
      return { kind: 'here', value: before !== null && isSameTree(before, paths) ? before : paths };
    }, (error: unknown) => failureOf(error, 'withheld')), access);
  return { texts, trees };
}

/** Reads the open file as the editor will ask for it, so that showing a new index takes no time. */
function* readOpenFile({ book, resolveXref }: ProjectSymbolIndex, file: string, content: string): Generator<unknown, void> {
  yield* book.linesInSteps(file, content);
  yield* book.deadLinksInSteps(file, content, (target) => resolveXref(target) !== 'unresolved');
}

/** What {@link UseProjectSymbolIndexResult.loadDocument} and `refresh` found once they had loaded what it could. */
export interface DocumentLoad {
  /** Paths of the files the document includes, the root among them, whose content could not be read. */
  readonly unreadable: readonly string[];
  /** False when the project's file list could not be read, so no include could be followed at all. */
  readonly fileListRead: boolean;
  /** The path of every file of the project by its id, as far as the list could be read. */
  readonly filePaths: ReadonlyMap<string, string>;
  /** Set when the index could not be made or the page was closed, so what is loaded may be older than what was asked for. */
  readonly incomplete?: true;
}

/** Options for {@link useProjectSymbolIndex}. */
interface UseProjectSymbolIndexOptions {
  /** The project whose files form the include tree. */
  projectId: string;
  /** Root of the include tree: the configured main file, or the open file when none. Null ⇒ no index. */
  rootFileId: string | null;
  /** The currently-open file id, whose live (unsaved) content overlays the persisted copy. */
  openFileId?: string | null;
  /** Live content of the open file; used instead of a fetch so in-progress edits are reflected. */
  liveContent?: string | null;
  /**
   * The project's render options as attribute values (lowercase name → value, without the `@`
   * soft-default marker). They are what every document starts from, so an `image::` target resolves
   * under the project's `imagesdir` where no document line sets one. A change applies without a rebuild.
   */
  projectAttributes?: ReadonlyMap<string, string>;
}

/** Result of {@link useProjectSymbolIndex}. */
interface UseProjectSymbolIndexResult {
  /** The current cross-file symbol index, or null when no root is configured. */
  index: ProjectSymbolIndex | null;
  /** Stable accessor returning the latest index (for CM extensions that capture a getter). */
  getIndex: () => ProjectSymbolIndex | null;
  /**
   * Snapshot of cached file contents keyed by project-relative path, with the open file's live
   * (unsaved) content overlaid — the input the preview's include assembler needs.
   *
   * @returns A path→content map covering the files fetched so far.
   */
  getFiles: () => Record<string, string>;
  /**
   * The resolved cross-document attribute scope for a file: the attributes it inherits from the
   * documents that include it (its ancestors along the include path from the root) merged with its
   * own definitions, with the file's own winning. This is the scope the editor uses to decide which
   * `{name}` references resolve cross-document and should highlight as known. Empty
   * before the index has built or when the file is unreachable from the root.
   *
   * @param fileId - Identifier of the file whose resolved scope is wanted.
   * @param renderer - The attributes a renderer sets itself, when the scope is for it to start from.
   * @returns The resolved attribute map (lowercase name → value); empty when none.
   */
  resolvedScopeOf: (fileId: string, renderer?: ReadonlyMap<string, string>) => ReadonlyMap<string, string>;
  /**
   * Force a full rebuild from the server, discarding the cached file contents and
   * tree. This is needed after an operation that rewrites persisted content
   * without a file-tree event, such as a project-wide symbol rename. Resolves when the
   * rebuild (and its content fetch) has settled, so a caller can await the refreshed content.
   *
   * @returns The files that could not be read, whose older text is still shown.
   */
  refresh: () => Promise<DocumentLoad>;
  /**
   * Loads every file the root includes, at any depth, and resolves only once they have all arrived or
   * failed. An export calls this first: the background build may still be fetching, and a render taken
   * before it finishes prints "Unresolved directive" where each missing include should be. Files whose
   * earlier read failed are read again, and so is an open file whose editor has not produced its text.
   *
   * @returns The files that still could not be read, which an export must not silently leave out.
   */
  loadDocument: () => Promise<DocumentLoad>;
  /**
   * Looks up the file node id for a project-relative path (reverse of pathOf).
   *
   * @param path - Project-relative path.
   * @returns The file node id, or null when the path is not in the tree.
   */
  fileIdForPath: (path: string) => string | null;
  /**
   * Counter that increments whenever a reachable non-open file's content changes (a collaborator's
   * live edit or save, delivered as a `content-changed` SSE frame). Consumers include this in
   * useMemo/useEffect dependency arrays to recompute derived views (assembled outline, highlighting,
   * heading IDs) when a related file changes.
   */
  reachableDocVersion: number;
}

/**
 * Build and maintain the cross-file AsciiDoc symbol index for the editor.
 *
 * Fetches each file reachable from the root through the cycle-guarded include walk
 * exactly once (`Fetched`, with capped concurrency) so a single
 * open/refresh of an N-file tree issues at most N content reads. `IndexRuns` decides when: shortly after a
 * change, one run at a time, and at once when the root (main-file) changes. Until a newer text is
 * here the older one stays. The open file's live content is laid over it, so the index reflects in-progress edits.
 *
 * A collaborator's change to a reachable non-open file arrives as a `content-changed` SSE frame
 * (server-originated, no per-file client socket): the handler invalidates that file's cache, rebuilds,
 * and bumps `reachableDocVersion` so every downstream derived view recomputes — independent of any UI
 * panel's visibility.
 *
 * @param options - {@link UseProjectSymbolIndexOptions}.
 * @returns The {@link UseProjectSymbolIndexResult}.
 */
export function useProjectSymbolIndex({
  projectId,
  rootFileId,
  openFileId,
  liveContent,
  projectAttributes = EMPTY_RESOLVED_SCOPE,
}: UseProjectSymbolIndexOptions): UseProjectSymbolIndexResult {
  const [index, setIndex] = useState<ProjectSymbolIndex | null>(null);
  // Read by the built index each time it is asked for a scope, so a changed render option applies to
  // the index already built.
  const projectAttributesReference = useRef(projectAttributes);
  projectAttributesReference.current = projectAttributes;
  const indexReference = useRef<ProjectSymbolIndex | null>(null);
  indexReference.current = index;

  const [reachableDocumentVersion, setReachableDocumentVersion] = useState(0);

  const fetched = useMemo(() => fetchedFrom(projectId), [projectId]);
  const { texts, trees } = fetched;
  const known = useMemo(() => new KnownFiles(), [projectId]);
  const runs = useRef(NO_RUNS);
  /** How many wait for all files, for an export or after a rename. */
  const documentLoads = useRef(0);
  /** What `reachableDocVersion` has announced, or null when a change is to be announced in any case. */
  const announced = useRef<string | null>('');
  // Memoises resolved scopes per (index identity, renderer, fileId): `effectiveAttributes` builds a fresh Map on
  // every call, so without this cache `resolvedScopeOf(fileId)` would return a new identity each render
  // and the editor's `[resolvedScope]` effect would re-dispatch CodeMirror effects + re-publish the
  // outline on every parent re-render (keystroke/cursor move). Invalidated whenever the index rebuilds.
  const scopeCache = useRef<{ index: ProjectSymbolIndex | null; byRenderer: Map<ReadonlyMap<string, string> | undefined, Map<string, ReadonlyMap<string, string>>> }>({
    index: null,
    byRenderer: new Map(),
  });

  // Hold the live overlay in a ref so a rebuild reads the latest text without re-subscribing.
  /** The text the open file had at the last notice of a change to it, or when its editor had one for the first time. */
  const shownText = useRef(liveContent ?? null);
  /** The same, at a notice that nothing its editor has shown since the one before accounts for. */
  const unseenAt = useRef<string | null>(null);
  const liveOverlay = useRef<{ id: string | null; text: string | null }>({
    id: openFileId ?? null,
    text: liveContent ?? null,
  });
  {
    const next = { id: openFileId ?? null, text: liveContent ?? null };
    const previous = liveOverlay.current;
    // When the open file changes, keep the file we're LEAVING from its last overlay
    // text before the overlay is reassigned to the new file. The open file is served from the overlay
    // (and excluded from fetching), so without this it would vanish from `getFiles()` the instant the
    // selection moves — collapsing the assembled full-document outline to the current-file fallback
    // for a frame until the next rebuild re-fetches it. Done during render so the assembled memo in
    // the same render already sees the committed content.
    if (previous.id !== null && previous.id !== next.id) {
      // The server saves later, so what it has may still be older than this. Its notice of the save comes then.
      if (previous.text === null) texts.changed(previous.id);
      else {
        texts.put(previous.id, previous.text);
        // Its editor has not shown what has changed, perhaps for want of a connection.
        if (unseenAt.current === previous.text) texts.changed(previous.id);
      }
      unseenAt.current = null;
    }
    if (previous.id !== next.id || previous.text === null) shownText.current = next.text;
    liveOverlay.current = next;
  }

  const pathsNow = useCallback((): FilePathIndex => trees.get(projectId) ?? NO_PATHS, [trees, projectId]);

  const readContent = useCallback((fileId: string): string | null => {
    const overlay = liveOverlay.current;
    if (overlay.id !== null && fileId === overlay.id && overlay.text !== null) return overlay.text;
    return texts.get(fileId);
  }, [texts]);

  /**
   * One run: everything the root reaches is asked for, and the index is made of it.
   *
   * @param signal - Says that the run is given up.
   * @returns When to ask again for what could not be had, or null.
   */
  const build = useCallback(async (signal: AbortSignal): Promise<number | null> => {
    const root = rootFileId;
    if (!root) {
      indexReference.current = null;
      setIndex(null);
      return null;
    }
    // Somebody waits, so what has failed is asked for again without waiting for its time.
    if (documentLoads.current > 0) {
      texts.tryAgain();
      trees.tryAgain();
    }
    // Without a tree the includes resolve as far as they did before.
    if (trees.needs(projectId)) await trees.fetch([projectId], signal);

    const { pathById, idByPath } = pathsNow();
    const resolveInclude = makeIncludeResolver((id) => pathById.get(id) ?? null, (path) => idByPath.get(path) ?? null);
    // The open file is served by its editor (overlay/Yjs sync), never fetched — fetching it would
    // add a redundant content round-trip per file open. While the editor has produced no text yet,
    // an export still needs one.
    const isInEditor = (id: string): boolean => id === liveOverlay.current.id && (liveOverlay.current.text !== null || documentLoads.current === 0);

    const asked: string[] = [];
    const wanted = new Set<string>();
    const completed = await fetchReachableContent({
      rootFileId: root,
      readContent,
      resolveInclude,
      needs: (id) => {
        if (isInEditor(id)) return false;
        wanted.add(id);
        return texts.needs(id);
      },
      fetchContents: (ids) => {
        asked.push(...ids);
        return texts.fetch(ids, signal);
      },
      signal,
      // Both renders read the files the index answers for (the PDF's image scopes too), each opening the
      // regions it opens with the project's render options.
      gatingSeeds: [RENDER_INTRINSIC_ATTRIBUTES, PDF_RENDER_INTRINSIC_ATTRIBUTES]
        .map((intrinsics) => renderGatingAttributes(intrinsics, projectAttributesReference.current)),
    });
    if (!completed) return null;

    // While the index is made, and as long as it is shown, each file has one text in it.
    const read = new Map<string, string | null>();
    const readOnce = (fileId: string): string | null => {
      const content = read.has(fileId) ? read.get(fileId) : readContent(fileId);
      read.set(fileId, content ?? null);
      return content ?? null;
    };
    const steps = projectSymbolIndexInSteps(root, readOnce, resolveInclude, root, (id) => pathById.get(id) ?? null, () => projectAttributesReference.current, known);
    const project = await withPauses(steps, signal);
    if (project === null) return null;
    // The next key goes on from the book as it is now.
    known.readings.forget('open');
    const { id: openId, text: openText } = liveOverlay.current;
    if (openId !== null && openText !== null) await withPauses(readOpenFile(project, openId, openText), signal);
    if (signal.aborted) return null;
    // Another file can be open before there is another index.
    Object.defineProperty(project, 'activeFileId', { get: () => liveOverlay.current.id ?? root });
    indexReference.current = project;
    setIndex(project);

    // Anything derived from `getFiles()` is now derived from something else. The FIRST run is the case
    // this exists for: the preview posts its render as soon as the panel opens, and until the include
    // tree's contents land `getFiles()` holds the open file alone — so the document renders with
    // "Unresolved directive in index.adoc" under every include line until their arrival is announced.
    // A run also follows every edit; one that brought nothing new stays quiet, or it would re-post a
    // render for files that had not changed.
    const revision = `${projectId} ${texts.revision} ${trees.revision}`;
    if (announced.current !== revision) setReachableDocumentVersion((v) => v + 1);
    announced.current = revision;
    // What has changed while it was loading is asked for again; with the index before this one its notice asked for no run.
    if (asked.some((id) => texts.needs(id))) runs.current.ask();
    const times = [texts.nextTry(wanted), trees.nextTry([projectId])].filter((time) => time !== null);
    return times.length === 0 ? null : Math.min(...times);
  }, [projectId, rootFileId, readContent, texts, trees, pathsNow, known]);

  const buildReference = useRef(build);
  buildReference.current = build;
  // Before the effects below, which ask it for runs.
  useEffect(() => {
    let nextTry: ReturnType<typeof setTimeout> | undefined;
    let isDue = false;
    const mine = new IndexRuns(async (signal) => {
      clearTimeout(nextTry);
      const time = await buildReference.current(signal);
      // It can have passed while the index was made.
      if (time !== null && !signal.aborted) nextTry = setTimeout(tryAgain, Math.max(0, time - Date.now()));
    });
    /** Nobody needs what has failed as long as nobody sees the page. */
    const tryAgain = (): void => {
      isDue = document.visibilityState === 'hidden';
      if (!isDue) mine.ask();
    };
    const handleVisibility = (): void => {
      if (isDue) tryAgain();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    runs.current = mine;
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      clearTimeout(nextTry);
      mine.close();
    };
  }, []);

  // Another project or root (main-file) makes another index, and so do other render options: they decide
  // which includes the renders follow. Compared by what they hold, as a caller may hand
  // the same options over in a new map on every render.
  const optionsKey = JSON.stringify([...projectAttributes]);
  useEffect(() => {
    runs.current.restart();
  }, [projectId, rootFileId, optionsKey]);

  // The open file has another text, or another file is open.
  useEffect(() => runs.current.ask(), [liveContent, openFileId]);

  /** Marks one text as changed, unless its editor holds it. */
  const textChanged = useCallback((fileId: string): void => {
    const { id, text } = liveOverlay.current;
    if (fileId !== id || text === null) texts.changed(fileId);
    else {
      // Else the notice is of what the editor has shown, such as the own typing, which the server may not have saved yet.
      if (shownText.current === text) unseenAt.current = text;
      shownText.current = text;
    }
  }, [texts]);

  const allChanged = useCallback((): void => {
    texts.allChanged();
    trees.allChanged();
  }, [texts, trees]);

  /** Any file may have changed, and nobody has said which: the open one too, whether or not its editor shows it. */
  const anyChanged = useCallback((): void => {
    allChanged();
    const { id } = liveOverlay.current;
    if (id !== null) textChanged(id);
  }, [allChanged, textChanged]);

  // A file came, went or has another name, so the paths and that file's text are old.
  const handleEvent = useCallback(
    (event: FileTreeEventDto) => {
      trees.changed(projectId);
      textChanged(event.fileNodeId);
      runs.current.ask();
    },
    [projectId, trees, textChanged],
  );

  // Any number of files changed at once.
  const handleTreeChanged = useCallback(() => {
    anyChanged();
    runs.current.ask();
  }, [anyChanged]);

  // Notices are lost while the stream is down. This comes again with each try to open it, so it asks the
  // server for nothing; the files are read again once the stream is back, or for the next edit.
  // So they are when it opens for the first time: the page shows what it has before that, and what was read until then
  // may have changed without a notice.
  const handleConnected = useCallback(() => {
    allChanged();
    texts.tryAgain();
    trees.tryAgain();
    runs.current.ask();
  }, [allChanged, texts, trees]);

  // A collaborator's live edit (or a peer's save) to a reachable, non-open file: every derived view
  // re-resolves from one refreshed snapshot.
  // The open file is skipped — its own editor holds the authoritative live copy. For a file known
  // to be outside this document's dependency graph no run starts, but its text is marked as old, so that
  // it is read again should the file enter the graph.
  const handleContentChanged = useCallback(
    ({ fileNodeId }: ContentChangedEventDto) => {
      textChanged(fileNodeId);
      if (fileNodeId === liveOverlay.current.id && liveOverlay.current.text !== null) return;
      const built = indexReference.current;
      if (built && !built.tree.nodes.includes(fileNodeId)) return;
      announced.current = null;
      runs.current.ask();
    },
    [textChanged],
  );

  useFileTreeEvents(projectId, {
    onFileTreeEvent: handleEvent,
    onContentChanged: handleContentChanged,
    onTreeChanged: handleTreeChanged,
    onAgentFileChanged: handleTreeChanged,
    onReconnect: anyChanged,
    onConnected: handleConnected,
  });

  const loadDocument = useCallback(async (): Promise<DocumentLoad> => {
    documentLoads.current += 1;
    const isComplete = await runs.current.fresh();
    documentLoads.current -= 1;
    const fileListRead = trees.get(projectId) !== null && !trees.hasFailed(projectId);
    if (!isComplete) return { unreadable: [], fileListRead, filePaths: pathsNow().pathById, incomplete: true };
    const { id: openId, text: openText } = liveOverlay.current;
    const unreadable = (indexReference.current?.tree.nodes ?? [])
      // An older text is known of one that could not be read now, which an export must not take for the present one.
      .filter((id) => !(id === openId && openText !== null) && (texts.get(id) === null || texts.hasFailed(id)))
      .map((id) => pathsNow().pathById.get(id) ?? id);
    return { unreadable, fileListRead, filePaths: pathsNow().pathById };
  }, [projectId, texts, trees, pathsNow]);

  // Reads everything again (used after a symbol rename rewrites persisted files without emitting a
  // file-tree event), in a run that starts from now on.
  const refresh = useCallback((): Promise<DocumentLoad> => {
    allChanged();
    return loadDocument();
  }, [allChanged, loadDocument]);

  const getIndex = useCallback(() => indexReference.current, []);
  // The resolved cross-document scope (inherited from ancestors + the file's own definitions, the
  // file's own winning) drives the editor's known-vs-unknown `{name}` highlighting.
  // `effectiveAttributes` already composes inheritance with the file's own entries — the same
  // result `resolveAttributeScope` produces against the project main file as root. The result is
  // cached per (index, renderer, fileId) so the returned Map keeps a STABLE identity across renders until the
  // index rebuilds — otherwise the editor re-runs its `[resolvedScope]` effect on every render.
  const resolvedScopeOf = useCallback((fileId: string, renderer?: ReadonlyMap<string, string>): ReadonlyMap<string, string> => {
    const current = indexReference.current;
    if (current === null) return EMPTY_RESOLVED_SCOPE;
    const cache = scopeCache.current;
    if (cache.index !== current) {
      cache.index = current;
      cache.byRenderer = new Map();
    }
    const byFile = cache.byRenderer.get(renderer) ?? new Map<string, ReadonlyMap<string, string>>();
    cache.byRenderer.set(renderer, byFile);
    let scope = byFile.get(fileId);
    if (scope === undefined) {
      scope = current.effectiveAttributes(fileId, renderer);
      byFile.set(fileId, scope);
    }
    return scope;
  }, []);
  const getFiles = useCallback((): Record<string, string> => {
    const files: Record<string, string> = {};
    for (const [id, path] of pathsNow().pathById) {
      const content = readContent(id);
      if (content !== null) files[path] = content;
    }
    return files;
  }, [readContent, pathsNow]);
  const fileIdForPath = useCallback(
    (path: string): string | null => pathsNow().idByPath.get(path) ?? null,
    [pathsNow],
  );
  return {
    index,
    getIndex,
    getFiles,
    resolvedScopeOf,
    refresh,
    loadDocument,
    fileIdForPath,
    reachableDocVersion: reachableDocumentVersion,
  };
}
