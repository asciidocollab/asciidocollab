'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';

/** What {@link useAccessRefresh} compares. */
interface AccessRefreshOptions {
  /** The project the page shows. */
  projectId: string;
  /** Whether the page was loaded for somebody whose role lets them change files. */
  mayWrite: boolean;
  /** What the collaboration server lets them do in the open file, or null while there is no session. */
  sessionMayWrite: boolean | null;
}

/**
 * Loads what the page knows about its person's role again when that role may have changed: when a member changed, and
 * when the open file's session lets them do something else than the page. The text and the open file stay as they are.
 *
 * @param options - The project, and both answers.
 */
export function useAccessRefresh({ projectId, mayWrite, sessionMayWrite }: AccessRefreshOptions): void {
  const router = useRouter();
  useFileTreeEvents(projectId, { onMembersChanged: () => router.refresh() });

  // With no event stream at that moment, the session is the one that knows.
  const disagrees = sessionMayWrite !== null && sessionMayWrite !== mayWrite;
  useEffect(() => {
    if (disagrees) router.refresh();
  }, [disagrees]);
}
