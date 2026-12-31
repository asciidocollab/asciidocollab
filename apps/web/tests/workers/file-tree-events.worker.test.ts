/** A stream the worker opened, driven by the test in place of the network. */
class FakeEventSource extends EventTarget {
  static readonly CLOSED = 2;
  static opened: FakeEventSource[] = [];
  readyState = 1;

  constructor(readonly url: string, readonly options?: EventSourceInit) {
    super();
    FakeEventSource.opened.push(this);
  }

  close(): void {
    this.readyState = FakeEventSource.CLOSED;
  }
}

/** The scope a SharedWorker script runs in. */
class FakeSharedWorkerGlobalScope extends EventTarget {}

/** One tab's end of the connection to the worker, recording what the worker posts to it. */
class FakePort extends EventTarget {
  readonly received: unknown[] = [];

  postMessage(message: unknown): void {
    this.received.push(message);
  }

  start(): void {
    // Nothing is queued before the worker listens.
  }

  /** Sends the worker a message from the tab. */
  send(data: unknown): void {
    this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

const API = 'http://api.test';
const previous = new Map<string, PropertyDescriptor | undefined>();
let scope: FakeSharedWorkerGlobalScope;

/** Connects one more tab to the worker. */
function connectTab(): FakePort {
  const port = new FakePort();
  const connect = new MessageEvent('connect');
  Object.defineProperty(connect, 'ports', { value: [port] });
  scope.dispatchEvent(connect);
  return port;
}

/** Gives a global for one test, remembering what it replaces. */
function provide(name: string, value: unknown): void {
  previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

beforeEach(() => {
  jest.useFakeTimers();
  FakeEventSource.opened = [];
  scope = new FakeSharedWorkerGlobalScope();
  provide('EventSource', FakeEventSource);
  // The script asks whether the global object is a shared worker's scope, then listens on it.
  provide('SharedWorkerGlobalScope', { [Symbol.hasInstance]: () => true });
  provide('addEventListener', scope.addEventListener.bind(scope));
  jest.isolateModules(() => {
    jest.requireActual('@/workers/file-tree-events.worker');
  });
});

afterEach(() => {
  jest.useRealTimers();
  for (const [name, descriptor] of previous) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
  previous.clear();
});

describe('the events worker, per project', () => {
  it('opens one stream for a project however many tabs listen, and closes it after the last leaves', () => {
    const [first, second] = [connectTab(), connectTab()];
    for (const tab of [first, second]) tab.send({ type: 'subscribe', projectId: 'p1', apiBase: API });
    expect(FakeEventSource.opened.map((source) => source.url)).toEqual([`${API}/projects/p1/events`]);
    const [source] = FakeEventSource.opened;
    source.dispatchEvent(new Event('open'));
    source.dispatchEvent(new MessageEvent('message', { data: '{"type":"tree-changed"}' }));
    source.dispatchEvent(new Event('error'));
    const received = [
      { type: 'sse-connected', projectId: 'p1' },
      { type: 'project-event', projectId: 'p1', event: { type: 'tree-changed' } },
      { type: 'reconnect', projectId: 'p1' },
    ];
    expect(first.received).toEqual(received);
    expect(second.received).toEqual(received);
    first.send({ type: 'unsubscribe', projectId: 'p1' });
    expect(source.readyState).toBe(1);
    second.send({ type: 'unsubscribe', projectId: 'p1' });
    expect(source.readyState).toBe(FakeEventSource.CLOSED);
  });
});

/** The server refuses the newest stream. */
function refuse(): void {
  const source = FakeEventSource.opened.at(-1);
  source?.close();
  source?.dispatchEvent(new Event('error'));
}

describe('the events worker, once the server has refused the stream of a project', () => {
  const ACCESS = `${API}/api/projects/p1/render-config`;
  const listen = { type: 'subscribe', projectId: 'p1', apiBase: API };
  const lost = { type: 'reconnect', projectId: 'p1' };
  const connected = { type: 'sse-connected', projectId: 'p1' };
  const askForAccess = jest.fn<Promise<{ ok: boolean; status: number }>, [string, RequestInit]>();

  beforeEach(() => {
    askForAccess.mockReset().mockResolvedValue({ ok: true, status: 200 });
    provide('fetch', askForAccess);
  });

  function openTab(): FakePort {
    const tab = connectTab();
    tab.send(listen);
    return tab;
  }

  it('opens it again, with waits that grow until it was open once', async () => {
    openTab();
    refuse();
    for (const wait of [30_000, 60_000, 120_000, 300_000, 300_000]) {
      const { length } = FakeEventSource.opened;
      await jest.advanceTimersByTimeAsync(wait - 1);
      expect(FakeEventSource.opened).toHaveLength(length);
      await jest.advanceTimersByTimeAsync(1);
      expect(FakeEventSource.opened).toHaveLength(length + 1);
      refuse();
    }
    await jest.advanceTimersByTimeAsync(300_000);
    FakeEventSource.opened.at(-1)?.dispatchEvent(new Event('open'));
    refuse();
    askForAccess.mockClear();
    await jest.advanceTimersByTimeAsync(30_000);
    expect(askForAccess.mock.calls).toEqual([[ACCESS, expect.objectContaining({ credentials: 'include' })]]);
    expect(FakeEventSource.opened).toHaveLength(8);
  });

  it.each([429, 500])('waits longer after the answer %i, and opens nothing before', async (status) => {
    openTab();
    refuse();
    askForAccess.mockResolvedValueOnce({ ok: false, status });
    await jest.advanceTimersByTimeAsync(89_999);
    expect(FakeEventSource.opened).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.opened).toHaveLength(2);
  });

  it('waits longer when the question gets no answer', async () => {
    openTab();
    refuse();
    askForAccess.mockImplementationOnce((_url, { signal }) => new Promise((_, fail) => {
      signal?.addEventListener('abort', () => fail(new Error('aborted')));
    }));
    await jest.advanceTimersByTimeAsync(30_000 + 20_000 + 59_999);
    expect(FakeEventSource.opened).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(FakeEventSource.opened).toHaveLength(2);
  });

  it.each([401, 403, 404])('stops after the answer %i, until another tab listens', async (status) => {
    const first = openTab();
    refuse();
    askForAccess.mockResolvedValue({ ok: false, status });
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(askForAccess).toHaveBeenCalledTimes(1);
    expect(FakeEventSource.opened).toHaveLength(1);

    const second = openTab();
    expect(FakeEventSource.opened).toHaveLength(2);
    FakeEventSource.opened[1].dispatchEvent(new Event('open'));
    expect(first.received).toEqual([lost, connected]);
    expect(second.received).toEqual([lost, connected]);
  });

  it('starts with the shortest wait for a tab that comes after it had stopped', async () => {
    openTab();
    refuse();
    askForAccess.mockResolvedValueOnce({ ok: false, status: 500 }).mockResolvedValueOnce({ ok: false, status: 401 });
    await jest.advanceTimersByTimeAsync(90_000);
    expect(askForAccess).toHaveBeenCalledTimes(2);
    openTab();
    refuse();
    askForAccess.mockResolvedValue({ ok: true, status: 200 });
    await jest.advanceTimersByTimeAsync(30_000);
    expect(FakeEventSource.opened).toHaveLength(3);
  });

  it('opens nothing when the last tab leaves while the question is on its way', async () => {
    const tab = openTab();
    refuse();
    askForAccess.mockImplementationOnce(() => new Promise((resolve) => {
      setTimeout(() => resolve({ ok: true, status: 200 }), 100);
    }));
    await jest.advanceTimersByTimeAsync(30_000);
    tab.send({ type: 'unsubscribe', projectId: 'p1' });
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(FakeEventSource.opened).toHaveLength(1);
  });

  it('tells a tab that comes later whether the stream is open, and a tab only once', () => {
    openTab();
    FakeEventSource.opened[0].dispatchEvent(new Event('open'));
    const later = openTab();
    later.send(listen);
    expect(later.received).toEqual([connected]);
  });
});

describe('the events worker, for the agents of every project', () => {
  const change = { projectId: 'p1', agents: { policyMode: 'SUGGEST_ONLY', activeUntil: [null] } };

  it('opens one signed-in stream for all tabs and hands each what it says', () => {
    const [first, second] = [connectTab(), connectTab()];
    for (const tab of [first, second]) tab.send({ type: 'subscribe-project-agents', apiBase: API });
    expect(FakeEventSource.opened).toHaveLength(1);
    const [source] = FakeEventSource.opened;
    expect(source.url).toBe(`${API}/auth/me/project-agent-events`);
    expect(source.options).toEqual({ withCredentials: true });
    source.dispatchEvent(new Event('open'));
    source.dispatchEvent(new MessageEvent('message', { data: JSON.stringify(change) }));
    const received = [{ type: 'project-agents-connected' }, { type: 'project-agents-event', event: change }];
    expect(first.received).toEqual(received);
    expect(second.received).toEqual(received);
  });

  it('closes the stream when its last tab leaves or closes', () => {
    const [first, second] = [connectTab(), connectTab()];
    for (const tab of [first, second]) tab.send({ type: 'subscribe-project-agents', apiBase: API });
    const [source] = FakeEventSource.opened;
    first.send({ type: 'unsubscribe-project-agents' });
    expect(source.readyState).toBe(1);
    second.dispatchEvent(new Event('close'));
    expect(source.readyState).toBe(FakeEventSource.CLOSED);
  });

  it('opens the stream again some time after the server refused it, which the browser never does', () => {
    const tab = connectTab();
    tab.send({ type: 'subscribe-project-agents', apiBase: API });
    const [refused] = FakeEventSource.opened;
    refused.readyState = FakeEventSource.CLOSED;
    refused.dispatchEvent(new Event('error'));
    jest.advanceTimersByTime(29_000);
    expect(FakeEventSource.opened).toHaveLength(1);
    jest.advanceTimersByTime(1000);
    expect(FakeEventSource.opened).toHaveLength(2);
    FakeEventSource.opened[1].dispatchEvent(new Event('open'));
    expect(tab.received).toEqual([{ type: 'project-agents-connected' }]);
  });

  it('leaves a dropped connection to the browser, which retries by itself', () => {
    connectTab().send({ type: 'subscribe-project-agents', apiBase: API });
    const [dropped] = FakeEventSource.opened;
    dropped.readyState = 0;
    dropped.dispatchEvent(new Event('error'));
    jest.advanceTimersByTime(60_000);
    expect(FakeEventSource.opened).toHaveLength(1);
  });

  it('does not open a refused stream again once nobody listens', () => {
    const tab = connectTab();
    tab.send({ type: 'subscribe-project-agents', apiBase: API });
    const [refused] = FakeEventSource.opened;
    refused.readyState = FakeEventSource.CLOSED;
    refused.dispatchEvent(new Event('error'));
    tab.send({ type: 'unsubscribe-project-agents' });
    jest.advanceTimersByTime(60_000);
    expect(FakeEventSource.opened).toHaveLength(1);
  });
});
