import type { DocumentRooms } from './extensions/deleted-documents.js';

/**
 * Looks from time to time for open rooms whose document no longer exists, and disconnects everyone from them. The
 * API and the git worker tell of their deletions at once; this is for those whose message did not arrive.
 *
 * A document has to be gone at two looks in a row: the demo project is deleted and built again under the same ids,
 * and one look may fall in between.
 *
 * @param rooms - Finds such rooms and ends their sessions.
 * @param intervalMs - How often to look.
 * @returns The timer, for the caller to stop.
 */
export function startOrphanedRoomWatchdog(rooms: DocumentRooms, intervalMs: number): ReturnType<typeof setInterval> {
  let goneBefore: readonly string[] = [];
  return setInterval(async () => {
    const gone = await rooms.findDeleted();
    const goneSince = gone.filter((name) => goneBefore.includes(name));
    goneBefore = gone;
    await rooms.end(goneSince);
  }, intervalMs);
}
