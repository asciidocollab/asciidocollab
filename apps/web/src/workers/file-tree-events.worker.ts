/// <reference lib="webworker" />

// SharedWorker: holds one EventSource per project, and one for the agents of every project of the signed-in
// person, and fans out their events to all connected tabs.

interface SubscribeMessage {
  type: 'subscribe';
  projectId: string;
  apiBase: string;
}

interface UnsubscribeMessage {
  type: 'unsubscribe';
  projectId: string;
}

interface SubscribeProjectAgentsMessage {
  type: 'subscribe-project-agents';
  apiBase: string;
}

interface UnsubscribeProjectAgentsMessage {
  type: 'unsubscribe-project-agents';
}

type WorkerMessage = SubscribeMessage | UnsubscribeMessage | SubscribeProjectAgentsMessage | UnsubscribeProjectAgentsMessage;

interface WorkerMessageEvent {
  data: WorkerMessage;
}

/** One stream and the tabs that listen to it. */
interface Channel {
  ports: MessagePort[];
  source: EventSource | null;
  reopening: ReturnType<typeof setTimeout> | undefined;
  /** How often it was tried to open the stream again since it was open. */
  tries: number;
  /** What the tabs were told last of the connection; null before it is known. */
  state: object | null;
  /** The server does not let this person listen, so nothing is tried until another tab asks. */
  isStopped: boolean;
}

/** Where a channel's events come from and what its tabs are told. */
interface ChannelKind {
  url: string;
  /**
   * Wraps an event for the tabs.
   *
   * @param data - What the stream sent, parsed.
   */
  event: (data: unknown) => object;
  /** The message once the connection is (re)established. */
  connected: object;
  /** The message when the connection drops, and on each failed retry; null tells the tabs nothing. */
  lost: object | null;
  /** How long to wait before each try to open a stream again that the server refused; the last one stays. */
  waits: readonly number[];
  /** What to ask before that, since an `EventSource` does not say why it was refused; null for nothing. */
  access: string | null;
}

/**
 * A browser retries a dropped stream by itself but never one the server refused, such as over a rate limit. The waits
 * grow, as the question before each try counts towards a limit as well.
 */
const PROJECT_WAITS = [30_000, 60_000, 120_000, 300_000];
const PROJECT_AGENTS_WAITS = [30_000];

/** How long the answer to that question may take. */
const ACCESS_LIMIT_MS = 20_000;

/** Never a project id, so the channel cannot be taken for a project's. */
const PROJECT_AGENTS = 'project-agents';

const channels = new Map<string, Channel>();

function projectKind(projectId: string, apiBase: string): ChannelKind {
  return {
    url: `${apiBase}/projects/${projectId}/events`,
    // Forward the full ProjectEventDto union (file-tree, content-changed, main-file-changed)
    // verbatim; the subscribing hook discriminates on the event's own `type`.
    event: (data) => ({ type: 'project-event', projectId, event: data }),
    // Connection-status edges, so subscribers can reflect true live/offline state; 'reconnect' is also the
    // resync signal, so consumers refetch once the stream is back.
    connected: { type: 'sse-connected', projectId },
    lost: { type: 'reconnect', projectId },
    waits: PROJECT_WAITS,
    access: `${apiBase}/api/projects/${projectId}/render-config`,
  };
}

function projectAgentsKind(apiBase: string): ChannelKind {
  return {
    url: `${apiBase}/auth/me/project-agent-events`,
    event: (data) => ({ type: 'project-agents-event', event: data }),
    connected: { type: 'project-agents-connected' },
    lost: null,
    waits: PROJECT_AGENTS_WAITS,
    access: null,
  };
}

/** Whether the server lets this person listen: `later` when it can not say so now. */
async function askForAccess(url: string): Promise<'yes' | 'no' | 'later'> {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), ACCESS_LIMIT_MS);
  try {
    const { ok, status } = await fetch(url, { credentials: 'include', signal: limit.signal });
    if (ok) return 'yes';
    return [401, 403, 404].includes(status) ? 'no' : 'later';
  } catch {
    return 'later';
  } finally {
    clearTimeout(timer);
  }
}

function openLater(channel: Channel, kind: ChannelKind): void {
  const wait = kind.waits[Math.min(channel.tries, kind.waits.length - 1)];
  channel.tries += 1;
  channel.reopening = setTimeout(() => void openAgain(channel, kind), wait);
}

async function openAgain(channel: Channel, kind: ChannelKind): Promise<void> {
  const access = kind.access === null ? 'yes' : await askForAccess(kind.access);
  // The last tab can have left while the question was on its way.
  if (channel.ports.length === 0) return;
  if (access === 'yes') openSource(channel, kind);
  else if (access === 'later') openLater(channel, kind);
  else channel.isStopped = true;
}

function openSource(channel: Channel, kind: ChannelKind): void {
  const tell = (message: object): void => {
    for (const port of channel.ports) port.postMessage(message);
  };
  const source = new EventSource(kind.url, { withCredentials: true });
  source.addEventListener('message', (event) => tell(kind.event(JSON.parse(event.data))));
  // 'open' fires when the SSE connection is (re)established; 'error' when it drops (and on each failed retry).
  source.addEventListener('open', () => {
    channel.tries = 0;
    channel.state = kind.connected;
    tell(kind.connected);
  });
  source.addEventListener('error', () => {
    channel.state = kind.lost;
    if (kind.lost !== null) tell(kind.lost);
    if (source.readyState === EventSource.CLOSED) openLater(channel, kind);
  });
  channel.source = source;
}

function addPort(key: string, port: MessagePort, kind: ChannelKind): void {
  const existing = channels.get(key);
  if (existing) {
    // Guard against duplicate subscriptions (e.g. React Strict Mode double-invoke)
    if (existing.ports.includes(port)) return;
    existing.ports.push(port);
    if (existing.state !== null) port.postMessage(existing.state);
    if (!existing.isStopped) return;
    // This tab may have been opened after signing in again.
    existing.isStopped = false;
    existing.tries = 0;
    openSource(existing, kind);
    return;
  }
  const channel: Channel = { ports: [port], source: null, reopening: undefined, tries: 0, state: null, isStopped: false };
  channels.set(key, channel);
  openSource(channel, kind);
}

function removePort(key: string, port: MessagePort): void {
  const channel = channels.get(key);
  if (!channel) return;
  const index = channel.ports.indexOf(port);
  if (index !== -1) channel.ports.splice(index, 1);
  if (channel.ports.length === 0) {
    channels.delete(key);
    clearTimeout(channel.reopening);
    channel.source?.close();
  }
}

if (globalThis instanceof SharedWorkerGlobalScope) {
  globalThis.addEventListener('connect', (connectEvent) => {
    if (!(connectEvent instanceof MessageEvent)) return;
    const port: MessagePort = connectEvent.ports[0];

    port.addEventListener('message', (event: WorkerMessageEvent) => {
      const message = event.data;

      switch (message.type) {
        case 'subscribe': {
          addPort(message.projectId, port, projectKind(message.projectId, message.apiBase));
          break;
        }
        case 'unsubscribe': {
          removePort(message.projectId, port);
          break;
        }
        case 'subscribe-project-agents': {
          addPort(PROJECT_AGENTS, port, projectAgentsKind(message.apiBase));
          break;
        }
        case 'unsubscribe-project-agents': {
          removePort(PROJECT_AGENTS, port);
          break;
        }
      }
    });

    port.addEventListener('close', () => {
      for (const key of channels.keys()) {
        removePort(key, port);
      }
    });

    port.start();
  });
}
