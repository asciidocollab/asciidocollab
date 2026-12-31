import type { Extension, onChangePayload } from '@hocuspocus/server';
import type { Logger } from 'pino';
import { isPresenceRoom, parseContentRoom } from '@asciidocollab/shared';

/** How long a room in which somebody never pauses goes without a notify, unless told otherwise. */
const MAX_WAIT_MS = 2000;

/** Options for {@link ChangeNotifierExtension}. */
export interface ChangeNotifierOptions {
  /** Base URL of the API internal server (e.g. `http://127.0.0.1:4001`). */
  apiInternalUrl: string;
  /** Path of the internal content-changed notify endpoint on that server. */
  notifyPath: string;
  /** Per-room debounce window (ms): a burst of live edits yields at most one notify per window. */
  debounceMs: number;
  /** How long a burst that never pauses may go without a notify (ms). */
  maxWaitMs?: number;
  /** Pino logger for best-effort failure diagnostics. */
  logger: Logger;
  /** Fetch implementation (defaults to global fetch); the composition root injects an mTLS fetch. */
  fetch?: typeof globalThis.fetch;
}

/**
 * Hocuspocus extension that tells the API a document's content changed so it can broadcast a
 * `content-changed` event to the project's SSE subscribers (research D2). The collab server is the
 * only place that sees a collaborator's UNSAVED live edits.
 *
 * It is a **dumb relay**: it parses the room name into `{ projectId, yjsStateId }`, debounces per
 * room, for two seconds at most, and POSTs those bare ids off the Yjs hot path. It does no AsciiDoc parsing — relevance is
 * decided client-side (research D4). Delivery is best-effort: a non-2xx or unreachable API is logged
 * and dropped; the next edit, a save, or an SSE reconnect recovers consistency.
 */
export class ChangeNotifierExtension implements Extension {
  private readonly url: string;
  private readonly debounceMs: number;
  private readonly logger: Logger;
  private readonly fetchFunction: typeof globalThis.fetch;
  private readonly maxWaitMs: number;
  /** For each room with a notify to come, the timer of the pause and that of the longest wait. */
  private readonly timers = new Map<string, { pause: NodeJS.Timeout; readonly longest: NodeJS.Timeout }>();

  /** Creates the extension resolving the notify URL from the base URL + path. */
  constructor(options: ChangeNotifierOptions) {
    this.url = new URL(options.notifyPath, options.apiInternalUrl).href;
    this.debounceMs = options.debounceMs;
    this.maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;
    this.logger = options.logger;
    this.fetchFunction = options.fetch ?? globalThis.fetch;
  }

  /**
   * Fires after a document's content actually changes — the authoritative, precise signal. Deliberately
   * NOT hooked into `beforeHandleMessage`: that fires for every raw inbound frame (awareness/cursor
   * traffic, initial sync on connect), which would both spam dependents on non-edits and let a steady
   * awareness stream keep resetting the per-room debounce so a real edit's notify never fires.
   */
  async onChange(payload: onChangePayload): Promise<void> {
    this.scheduleNotify(payload.documentName);
  }

  /** Clears any pending timers so a shutting-down server has no dangling notifications. */
  async onDestroy(): Promise<void> {
    for (const documentName of this.timers.keys()) this.stopWaiting(documentName);
  }

  /** Starts or refreshes the wait of a content room; presence rooms are skipped. */
  private scheduleNotify(documentName: string): void {
    if (isPresenceRoom(documentName)) return;
    const room = parseContentRoom(documentName);
    if (!room) return;

    const notify = (): void => {
      this.stopWaiting(documentName);
      void this.notify(room.projectId, room.yjsStateId);
    };
    const start = (ms: number): NodeJS.Timeout => {
      const timer = setTimeout(notify, ms);
      timer.unref?.();
      return timer;
    };
    const waiting = this.timers.get(documentName);
    if (waiting) {
      clearTimeout(waiting.pause);
      waiting.pause = start(this.debounceMs);
    } else {
      // Counted from the first change, so that a person who never pauses is seen by others too.
      this.timers.set(documentName, { pause: start(this.debounceMs), longest: start(this.maxWaitMs) });
    }
  }

  private stopWaiting(documentName: string): void {
    const waiting = this.timers.get(documentName);
    clearTimeout(waiting?.pause);
    clearTimeout(waiting?.longest);
    this.timers.delete(documentName);
  }

  /** POSTs the bare ids to the API internal notify endpoint, tolerating any failure. */
  private async notify(projectId: string, yjsStateId: string): Promise<void> {
    try {
      const response = await this.fetchFunction(this.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId, yjsStateId }),
      });
      if (!response.ok) {
        this.logger.warn({ status: response.status, projectId }, 'content-changed notify returned non-2xx (best-effort)');
      }
    } catch (error) {
      this.logger.warn({ err: error, projectId }, 'content-changed notify failed (best-effort)');
    }
  }
}
