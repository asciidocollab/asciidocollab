'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useProjectFileChanges } from '@/hooks/use-project-file-changes';
import { fetchProjectFileTree } from '@/lib/api/file-tree';
import { buildFilePathIndex } from '@/lib/codemirror/file-path-index';
import { isFontPath } from '@/lib/pdf/collect-referenced-assets';
import { fetchProjectAsset } from '@/lib/pdf/fetch-project-asset';
import type { FaceIdentity } from '@/lib/print-preview/font-metrics';
import { declareFont, groupProjectFonts, identifyFont, type ProjectFont } from '@/lib/theme-editing/project-fonts';

/** The fonts that a member can take from the files of the project. */
export interface ProjectFontChoices {
  /** Whether the files are still being looked into. */
  readonly isLoading: boolean;
  /** The fonts found, as this theme would declare them. */
  readonly fonts: readonly ProjectFont[];
  /** The font files that the PDF cannot use. */
  readonly unusable: readonly string[];
  /** The font files that could not be loaded. The next call of {@link load} tries them again. */
  readonly unread: readonly string[];
  /** Whether the list of files could not be loaded, so that nothing is known. The next call of {@link load} asks again. */
  readonly isListMissing: boolean;
  /** The project paths of all font files, or undefined while they are not known. */
  readonly files: ReadonlySet<string> | undefined;
  /** Look into the files. They can be large, so this waits until somebody wants to choose. */
  readonly load: () => void;
}

/** How many font files are fetched at the same time. */
const PARALLEL_FETCHES = 4;

interface Found {
  /** The files that were looked into. */
  readonly files: ReadonlySet<string>;
  readonly families: ReturnType<typeof groupProjectFonts>['families'];
  readonly unusable: readonly string[];
  readonly unread: readonly string[];
}

/** Look into every file that is not known yet. The files themselves are not kept, nor is a failure to load one. */
async function identifyAll(projectId: string, paths: Iterable<string>, known: Map<string, FaceIdentity | undefined>): Promise<void> {
  const waiting = [...paths].filter((path) => !known.has(path));
  const next = async (): Promise<void> => {
    for (let path = waiting.shift(); path !== undefined; path = waiting.shift()) {
      const bytes = await fetchProjectAsset(projectId, path);
      if (bytes !== null) known.set(path, identifyFont(path, bytes));
    }
  };
  await Promise.all(Array.from({ length: PARALLEL_FETCHES }, next));
}

/**
 * Finds the fonts among the files of a project.
 *
 * @param projectId - The project, or undefined for a theme outside of one.
 * @param themePath - Where the theme is that is to use them.
 * @returns The fonts, once {@link ProjectFontChoices.load} was called.
 */
export function useProjectFonts(projectId: string | undefined, themePath: string): ProjectFontChoices {
  const [files, setFiles] = useState<ReadonlySet<string>>();
  const [found, setFound] = useState<Found>();
  const [isListMissing, setIsListMissing] = useState(false);
  const [attempt, setAttempt] = useState(0);
  /** Whether another look would find more than the last one. */
  const isWorthwhile = useRef(true);
  const [revision, setRevision] = useState(0);
  // Another map after every change, so that a file fetched before it cannot answer for the one after it.
  const known = useRef(new Map<string, FaceIdentity | undefined>());

  useProjectFileChanges(projectId, {
    onFileChanged: (path) => {
      known.current = new Map([...known.current].filter(([other]) => other !== path));
      setRevision((current) => current + 1);
    },
    onAllFilesChanged: () => {
      known.current = new Map();
      setRevision((current) => current + 1);
    },
  });

  useEffect(() => {
    if (projectId === undefined) return;
    let isCurrent = true;
    const read = async (): Promise<void> => {
      try {
        const { pathById } = buildFilePathIndex(await fetchProjectFileTree(projectId));
        if (!isCurrent) return;
        setFiles(new Set([...pathById.values()].filter((path) => isFontPath(path))));
        setIsListMissing(false);
      } catch {
        // Without the list nothing is known to be missing, so what is shown stays as it is.
        if (isCurrent) setIsListMissing(true);
      }
    };
    void read();
    return () => {
      isCurrent = false;
    };
  }, [projectId, revision]);

  useEffect(() => {
    if (projectId === undefined || files === undefined || attempt === 0) return;
    let isCurrent = true;
    const identities = known.current;
    const look = async (): Promise<void> => {
      await identifyAll(projectId, files, identities);
      if (!isCurrent) return;
      const [read, unread] = [true, false].map((isRead) => [...files].filter((path) => identities.has(path) === isRead));
      isWorthwhile.current = unread.length > 0;
      setFound({ files, unread, ...groupProjectFonts(read.map((path) => ({ path, identity: identities.get(path) }))) });
    };
    void look();
    return () => {
      isCurrent = false;
    };
  }, [projectId, files, attempt]);

  const load = useCallback(() => {
    if (isListMissing) {
      setIsListMissing(false);
      setRevision((current) => current + 1);
    }
    if (!isWorthwhile.current) return;
    isWorthwhile.current = false;
    setAttempt((current) => current + 1);
  }, [isListMissing]);
  return useMemo(
    () => ({
      isLoading: projectId !== undefined && attempt > 0 && (files === undefined ? !isListMissing : found?.files !== files),
      isListMissing: isListMissing && files === undefined,
      fonts: (found?.families ?? []).flatMap((family) => declareFont(family, themePath) ?? []),
      unusable: found?.unusable ?? [],
      unread: found?.unread ?? [],
      files,
      load,
    }),
    [projectId, attempt, files, isListMissing, found, themePath, load],
  );
}
