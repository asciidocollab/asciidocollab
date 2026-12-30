'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { getDocumentContent } from '@/lib/api/file-content';
import { useProjectFileChanges } from '@/hooks/use-project-file-changes';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { buildFilePathIndex } from '@/lib/codemirror/file-path-index';
import {
  createAuxiliaryTextCache,
  type AuxiliaryFileEntry,
} from '@/lib/pdf/auxiliary-text-cache';

/** The auxiliary text files a project's renders need, plus the signal to rebuild when they change. */
export interface ProjectAuxiliaryTextCache {
  /**
   * The theme / bibliography contents fetched so far, keyed by project-relative path. Read
   * synchronously while building a render snapshot.
   *
   * @returns A path→content map; a fresh object each call.
   */
  getAuxiliaryFiles: () => Record<string, string>;
  /** Increments whenever the held contents change, so a snapshot memo rebuilds to include them. */
  auxiliaryVersion: number;
  /** The paths of all files of the project, held or not, or `undefined` while they are not known. */
  projectPaths: readonly string[] | undefined;
  /**
   * Resolves once everything asked for so far has been answered, for a render that cannot be done again.
   * When no request for the list of files has succeeded yet, it takes the known one, or asks again without one.
   *
   * @param known - The path of every file by its id, when the caller has read the list itself.
   * @returns The paths of all files of the project, or `undefined` when they could not be listed.
   */
  whenAuxiliaryFilesLoaded: (known?: ReadonlyMap<string, string>) => Promise<readonly string[] | undefined>;
  /**
   * Fetches a file that is not held, such as a theme whose request failed before.
   *
   * @param path - Its project path.
   * @returns Whether it arrived.
   */
  loadAuxiliaryFile: (path: string) => Promise<boolean>;
  /**
   * Reads any text file of the project, and keeps it current from then on: `auxiliaryVersion` counts its changes.
   *
   * @param path - Its project path.
   * @returns Its text, or `undefined` when the project has no such file.
   * @throws {Error} When the file, or the list of files, cannot be loaded.
   */
  readAuxiliaryFile: (path: string) => Promise<string | undefined>;
  /**
   * Fetches the files a theme extends, from its text as it is being typed. The stored text of a theme
   * needs no such call.
   *
   * @param path - The theme's project path.
   * @param text - Its text at present.
   * @returns The project paths of those that are there and could not be read. The renderer drops the
   *   whole theme without them.
   */
  loadThemeParents: (path: string, text: string) => Promise<readonly string[]>;
}

/**
 * Keep a project's render-only text files (the PDF theme, the `.bib`) current.
 *
 * These files sit outside the `include::` graph the symbol index walks, so nothing else fetches them
 * or notices when a collaborator edits one. Seeded from the file tree and driven by the UNFILTERED
 * `content-changed` stream, this hook is what makes an export actually carry the project's theme —
 * see `lib/pdf/auxiliary-text-cache` for the defect it closes.
 *
 * @param projectId - The project whose auxiliary files are cached; the cache resets when it changes.
 * @param contentChangedNonce - Bumped by the layout for EVERY `content-changed` frame, unfiltered.
 * @param changedFileNodeId - The file node the most recent frame named, so only it is refetched.
 * @returns The {@link ProjectAuxiliaryTextCache} accessors.
 */
export function useProjectAuxiliaryTextCache(
  projectId: string,
  contentChangedNonce: number,
  changedFileNodeId: string | null,
): ProjectAuxiliaryTextCache {
  const cache = useRef(createAuxiliaryTextCache((fileNodeId) => getDocumentContent(projectId, fileNodeId)));
  const [auxiliaryVersion, setAuxiliaryVersion] = useState(0);
  const [listed, setListed] = useState<{ readonly projectId: string; readonly paths: readonly string[] }>();
  /** The latest read of the tree and the files in it. */
  const loading = useRef<Promise<void>>(Promise.resolve());

  /** How many times the tree was asked for, and which of those times gave the list that is held. */
  const asked = useRef(0);
  const held = useRef(0);

  // A project switch invalidates everything held: paths are project-relative, and a stale theme from
  // the previous project would otherwise be discovered and applied to this one's renders.
  useEffect(() => {
    cache.current = createAuxiliaryTextCache((fileNodeId) => getDocumentContent(projectId, fileNodeId));
    setAuxiliaryVersion((version) => version + 1);
  }, [projectId]);

  // A pull or a branch switch announces no file by name and sends no `content-changed` frame for a theme
  // nobody has open, so the held files are read again after a change to the tree as well.
  const [treeRevision, setTreeRevision] = useState(0);
  useProjectFileChanges(projectId, {
    onFileChanged: () => setTreeRevision((revision) => revision + 1),
    onAllFilesChanged: () => {
      cache.current.invalidateAll();
      setTreeRevision((revision) => revision + 1);
    },
  });

  const load = useCallback(async (known?: ReadonlyMap<string, string>): Promise<void> => {
    const target = cache.current;
    asked.current += 1;
    const order = asked.current;
    let entries: AuxiliaryFileEntry[];
    try {
      const pathById = known ?? buildFilePathIndex(await fetchProjectFileTree(projectId)).pathById;
      entries = [...pathById].map(([fileNodeId, path]) => ({ fileNodeId, path }));
    } catch {
      // The tree is unreadable (offline, permissions). Keep whatever is already held rather than
      // dropping the theme mid-session; the next frame retries.
      return;
    }
    // An older answer can arrive after a newer one, and would take out what was added in between.
    if (order < held.current) return;
    held.current = order;
    const paths = entries.map(({ path }) => path);
    // Kept while it is the same, as each read of the tree gives a new list.
    if (cache.current === target) setListed((last) => (last?.projectId === projectId && last.paths.join('\n') === paths.join('\n') ? last : { projectId, paths }));
    const changed = await target.sync(entries);
    // Only signal a rebuild while this cache is still the active one — a late resolve after a
    // project switch must not make the new project re-render against the old project's files. A read
    // that a newer one has overtaken still signals: what it brought is held, so the newer one finds
    // nothing left to report.
    if (changed && cache.current === target) setAuxiliaryVersion((version) => version + 1);
  }, [projectId]);

  // Re-read the tree and refill on every content-changed frame and every change to the tree. The frames are unfiltered on purpose:
  // the symbol index filters its own by include-reachability, and a theme is never reachable, so a
  // collaborator's theme edit would be invisible to any filtered subscription.
  useEffect(() => {
    if (changedFileNodeId !== null) cache.current.invalidate(changedFileNodeId);
    loading.current = load();
  }, [load, contentChangedNonce, changedFileNodeId, treeRevision]);

  const getAuxiliaryFiles = useCallback(() => cache.current.getFiles(), []);

  const whenAuxiliaryFilesLoaded = useCallback(async (known?: ReadonlyMap<string, string>) => {
    const settle = async (): Promise<void> => {
      let latest: Promise<void>;
      do {
        latest = loading.current;
        await latest;
      } while (latest !== loading.current);
    };
    await settle();
    if (cache.current.getProjectPaths() === undefined) {
      loading.current = load(known);
      await settle();
    }
    return cache.current.getProjectPaths();
  }, [load]);

  const loadAuxiliaryFile = useCallback(async (path: string) => {
    const target = cache.current;
    const hasArrived = await target.loadFile(path);
    if (hasArrived && cache.current === target) setAuxiliaryVersion((version) => version + 1);
    return hasArrived;
  }, []);

  const readAuxiliaryFile = useCallback(async (path: string) => {
    if ((await whenAuxiliaryFilesLoaded()) === undefined) throw new Error("The project's file list could not be loaded.");
    return cache.current.readFile(path);
  }, [whenAuxiliaryFilesLoaded]);

  const loadThemeParents = useCallback(async (path: string, text: string) => {
    const target = cache.current;
    const { changed, unread } = await target.loadParents(path, text);
    if (changed && cache.current === target) setAuxiliaryVersion((version) => version + 1);
    return unread;
  }, []);

  const projectPaths = listed?.projectId === projectId ? listed.paths : undefined;
  return { getAuxiliaryFiles, auxiliaryVersion, projectPaths, whenAuxiliaryFilesLoaded, loadAuxiliaryFile, readAuxiliaryFile, loadThemeParents };
}
