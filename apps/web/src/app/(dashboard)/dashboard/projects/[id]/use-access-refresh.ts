'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useFileTreeEvents } from '@/hooks/use-file-tree-events';
import { authApi } from '@/lib/api/auth';
import { membersApi } from '@/lib/api/members';
import type { ProjectMemberRole } from '@/lib/api/projects';
import { askUntilAnswered } from '@/lib/ask-until-answered';

/** What {@link useAccessRefresh} compares. */
interface AccessRefreshOptions {
  /** The project the page shows. */
  projectId: string;
  /** The person the page was loaded for. */
  userId: string;
  /** The role the page was loaded with. */
  role: ProjectMemberRole;
  /** What the collaboration server lets them do in the open file, or null while there is no session. */
  sessionMayWrite: boolean | null;
}

/** The present role of somebody, or null when they are no member or the browser is signed in as somebody else. */
async function findRole(projectId: string, userId: string): Promise<ProjectMemberRole | null> {
  const me = await authApi.me();
  if (me.userId !== userId) return null;
  const { data } = await membersApi.list(projectId);
  return data.members.find((member) => member.userId === userId)?.role ?? null;
}

/**
 * Loads the page's own data again when its person has another role than it was loaded with. It looks when a member
 * changed, and when the open file's session lets them do something else than the page. The text and the open file stay
 * as they are.
 *
 * Loading it for a browser that is signed out, or for somebody who is no member any more, would lead away from the
 * page and the text on it. So the browser asks who is signed in first, and with what role.
 *
 * @param options - The project, its person, and what both say of them.
 */
export function useAccessRefresh({ projectId, userId, role, sessionMayWrite }: AccessRefreshOptions): void {
  const router = useRouter();
  const [membersChanged, setMembersChanged] = useState(0);
  useFileTreeEvents(projectId, { onMembersChanged: () => setMembersChanged((count) => count + 1) });
  const roleReference = useRef(role);
  roleReference.current = role;

  // With no event stream at that moment, the session is the one that knows.
  const disagrees = sessionMayWrite !== null && sessionMayWrite !== (role !== 'viewer');
  useEffect(() => {
    if (membersChanged === 0 && !disagrees) return;
    return askUntilAnswered(
      () => findRole(projectId, userId),
      (found) => {
        if (found !== null && found !== roleReference.current) router.refresh();
      },
    );
  }, [projectId, userId, membersChanged, disagrees]);
}
