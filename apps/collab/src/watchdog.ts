import type { DocumentRooms } from './extensions/deleted-documents.js';
import type { ConnectionChecks } from './extensions/open-connections.js';

/**
 * Looks from time to time for open rooms whose document no longer exists, and disconnects everyone from them. The
 * API and the git worker tell of their deletions at once; this is for those whose message did not arrive.
 *
 * A document has to be gone at two looks in a row: one look may fall in the moment in which the demo project is built
 * again, and its pages would be told that the project was deleted.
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

/**
 * Asks the API from time to time whether everybody who is connected still may be. The API tells of a change of
 * somebody's access at once; this is for a message that did not arrive. A sign-in that only ran out ends
 * nothing. A round that takes longer than the interval leaves the next one out.
 *
 * @param connections - The open connections.
 * @param intervalMs - How often to ask.
 * @returns The timer, for the caller to stop.
 */
export function startConnectionChecks(connections: Pick<ConnectionChecks, 'checkAll'>, intervalMs: number): ReturnType<typeof setInterval> {
  let isRunning = false;
  return setInterval(async () => {
    if (isRunning) return;
    isRunning = true;
    await connections.checkAll();
    isRunning = false;
  }, intervalMs);
}
