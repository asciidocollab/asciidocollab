import type { Extension, onListenPayload } from '@hocuspocus/server';
import { AWARENESS_STILL_THERE } from '@asciidocollab/shared';

/**
 * How often clients are asked to renew their state. Peers give up a client that has said nothing for thirty
 * seconds, so one answer can be late, or get lost, before anybody disappears from a screen.
 */
const BEAT_MS = 12_000;

/**
 * Keeps people on the screen of the others while their page is in the background. Clients renew their state on
 * a timer, which browsers slow down there to once a minute or less, while peers and the server give a silent
 * client up after thirty seconds. Messages are not slowed down, so the server asks and the client answers. The
 * question also keeps the provider from closing a connection on which it has received nothing for thirty seconds.
 *
 * A client that does not answer, such as a computer that went to sleep, is given up as before.
 */
export class PresenceBeatExtension implements Extension {
  private timer: ReturnType<typeof setInterval> | undefined;

  /**
   * Creates the beat; it starts with the server.
   *
   * @param beatMs - Milliseconds between two questions.
   */
  constructor(private readonly beatMs = BEAT_MS) {}

  /**
   * Starts asking everybody in every open room: one timer for the server, none for a room.
   *
   * @param payload - The server that started to listen.
   * @returns Resolves at once.
   */
  async onListen({ instance }: Pick<onListenPayload, 'instance'>): Promise<void> {
    this.timer = setInterval(() => {
      for (const document of instance.documents.values()) document.broadcastStateless(AWARENESS_STILL_THERE);
    }, this.beatMs);
  }

  /**
   * Stops asking when the server stops.
   *
   * @returns Resolves at once.
   */
  async onDestroy(): Promise<void> {
    clearInterval(this.timer);
  }
}
