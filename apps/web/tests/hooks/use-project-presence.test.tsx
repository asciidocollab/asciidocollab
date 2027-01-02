// Tests for apps/web/src/hooks/use-project-presence.ts
import type { ProjectEnd } from '@/lib/collab/session-end';
import { renderHook, act } from '@testing-library/react';
import * as Y from 'yjs';
import { Awareness } from 'y-protocols/awareness';
import { awarenessIdTakenMessage, COLLAB_ACCESS_CHANGED, COLLAB_OTHER_USER, COLLAB_PROJECT_DELETED, COLLAB_SIGNED_OUT, type AgentAwarenessUser } from '@asciidocollab/shared';
import {
  useProjectPresence,
  type PresenceAwareness,
  type PresenceProvider,
} from '@/hooks/use-project-presence';
import { ApiError } from '@/lib/api/transport';
import type { AwarenessUser } from '@/lib/collab/awareness-user';

const mockGetProject = jest.fn();
jest.mock('@/lib/api/auth', () => ({ authApi: { me: async () => ({ userId: 'u' }) } }));
jest.mock('@/lib/api/projects', () => ({ projectsApi: { get: (id: string) => mockGetProject(id) } }));

function fakeUser(userId: string, name: string, avatarKey: string | null = null): AwarenessUser {
  return { userId, name, color: '#30bced', colorLight: '#30bced33', avatarKey };
}

interface FakeState {
  user?: AwarenessUser | AgentAwarenessUser;
  openFileNodeId?: string | null;
  cursorLine?: number;
}

/** The awareness of a room whose states a test sets by hand, and then reports with `emit`. */
interface FakeAwareness extends PresenceAwareness {
  emit: () => void;
}

function fakeAwareness(localClientId: number, states: Map<number, FakeState>): FakeAwareness {
  const handlers: Array<Parameters<PresenceAwareness['on']>[1]> = [];
  return {
    clientID: localClientId,
    getStates: () => states,
    setLocalStateField: jest.fn((field: string, value: unknown) => {
      states.set(localClientId, { ...states.get(localClientId), [field]: value });
    }),
    setLocalState: jest.fn(),
    getLocalState: () => {
      const state = states.get(localClientId);
      return state === undefined ? null : { ...state };
    },
    on: (event, handler) => { if (event === 'change') handlers.push(handler); },
    off: (_event, handler) => {
      const index = handlers.indexOf(handler);
      if (index !== -1) handlers.splice(index, 1);
    },
    emit: () => { for (const handler of handlers) handler({ added: [], updated: [], removed: [] }, 'test'); },
  };
}

function render(options: {
  states: Map<number, FakeState>;
  localClientId: number;
  openFileNodeId: string | null;
  capture?: (document: Y.Doc) => void;
}) {
  const awareness = fakeAwareness(options.localClientId, options.states);
  const provider: PresenceProvider = { awareness, destroy: jest.fn(), askAgain: jest.fn(), on: jest.fn(), off: jest.fn() };
  const createProvider = ({ document }: { document: Y.Doc }) => {
    options.capture?.(document);
    return provider;
  };
  const result = renderHook(() =>
    useProjectPresence({
      projectId: '550e8400-e29b-41d4-a716-446655440000',
      enabled: true,
      user: { userId: 'u-local', name: 'Me' },
      openFileNodeId: options.openFileNodeId,
      createProvider,
    }),
  );
  return { ...result, awareness };
}

describe('useProjectPresence', () => {
  test('groups other users by the file they have open, excluding the local client', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: 'file-a' }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
      [3, { user: fakeUser('u-cy', 'Cy'), openFileNodeId: 'file-b' }],
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: 'file-a' });

    // file-a is open by the local client AND Bea, but only Bea (an *other* user) is reported.
    expect(result.current.get('file-a')?.map((p) => p.name)).toEqual(['Bea']);
    expect(result.current.get('file-b')?.map((p) => p.name)).toEqual(['Cy']);
  });

  test('dedupes the same user open in multiple tabs to a single participant per file', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
      [3, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: null });

    expect(result.current.get('file-a')).toHaveLength(1);
  });

  test('does not report a file as open-by-others when only the local client has it open', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: 'file-a' }],
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: 'file-a' });

    expect(result.current.has('file-a')).toBe(false);
  });

  test('publishes the local user and openFileNodeId, and binds NO shared document content', () => {
    const states = new Map<number, FakeState>([[1, {}]]);
    let capturedDoc: Y.Doc | undefined;
    const { awareness } = render({ states, localClientId: 1, openFileNodeId: 'file-a', capture: (d) => { capturedDoc = d; } });

    expect(awareness.setLocalStateField).toHaveBeenCalledWith('user', expect.objectContaining({ userId: 'u-local' }));
    expect(awareness.setLocalStateField).toHaveBeenCalledWith('openFileNodeId', 'file-a');
    // Awareness-only: the hook must never create a shared Yjs type (document content) on the room doc.
    expect(capturedDoc?.share.size).toBe(0);
  });

  test('clears a file from the map when the peer holding it leaves (awareness change)', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    expect(result.current.has('file-a')).toBe(true);

    act(() => {
      states.delete(2); // Bea disconnects → awareness removes her entry and emits change.
      awareness.emit();
    });
    expect(result.current.has('file-a')).toBe(false);
  });

  test('returns an empty map and does not connect when disabled', () => {
    const createProvider = jest.fn();
    const { result } = renderHook(() =>
      useProjectPresence({ projectId: 'p', enabled: false, user: { userId: 'u', name: 'Me' }, openFileNodeId: null, createProvider }),
    );
    expect(result.current.size).toBe(0);
    expect(createProvider).not.toHaveBeenCalled();
  });

  test('does not connect when no user identity is provided', () => {
    const createProvider = jest.fn();
    const { result } = renderHook(() =>
      useProjectPresence({ projectId: 'p', enabled: true, user: undefined, openFileNodeId: null, createProvider }),
    );
    expect(result.current.size).toBe(0);
    expect(createProvider).not.toHaveBeenCalled();
  });

  test('tolerates a provider with no awareness and still destroys on unmount', () => {
    const provider: PresenceProvider = { awareness: null, destroy: jest.fn(), askAgain: jest.fn(), on: jest.fn(), off: jest.fn() };
    const { result, unmount } = renderHook(() =>
      useProjectPresence({ projectId: 'p', enabled: true, user: { userId: 'u', name: 'Me' }, openFileNodeId: null, createProvider: () => provider }),
    );
    expect(result.current.size).toBe(0);
    unmount();
    expect(provider.destroy).toHaveBeenCalled();
  });

  test('keeps the same map reference when an awareness change does not alter the mapping', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    const first = result.current;
    act(() => { awareness.emit(); }); // identical states → identical mapping
    expect(result.current).toBe(first); // no new Map → no needless tree re-render
  });

  test('updates when another user joins the same file', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    expect(result.current.get('file-a')).toHaveLength(1);
    act(() => { states.set(3, { user: fakeUser('u-cy', 'Cy'), openFileNodeId: 'file-a' }); awareness.emit(); });
    expect(result.current.get('file-a')).toHaveLength(2);
  });

  test('updates when a peer switches to a different file', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    act(() => { states.set(2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-b' }); awareness.emit(); });
    expect(result.current.has('file-a')).toBe(false);
    expect(result.current.has('file-b')).toBe(true);
  });

  test('updates when a peer is renamed', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    act(() => { states.set(2, { user: fakeUser('u-bea', 'Beatrice'), openFileNodeId: 'file-a' }); awareness.emit(); });
    expect(result.current.get('file-a')?.[0].name).toBe('Beatrice');
  });

  test('updates when a peer changes only their avatar', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea', 'initials'), openFileNodeId: 'file-a' }],
    ]);
    const { result, awareness } = render({ states, localClientId: 1, openFileNodeId: null });
    expect(result.current.get('file-a')?.[0].avatarKey).toBe('initials');
    // Only the avatar changes — same user, name, file, cursor — and the marker must still refresh.
    act(() => { states.set(2, { user: fakeUser('u-bea', 'Bea', 'bottts:3'), openFileNodeId: 'file-a' }); awareness.emit(); });
    expect(result.current.get('file-a')?.[0].avatarKey).toBe('bottts:3');
  });

  test('excludes the local user\'s own other tabs (same userId, different client)', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }], // this tab
      [2, { user: fakeUser('u-local', 'Me'), openFileNodeId: 'file-a' }], // same user, another tab
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: null });
    // The viewer's own other tab must NOT mark file-a as "open by others".
    expect(result.current.has('file-a')).toBe(false);
  });

  test('republishes openFileNodeId on reconnect when the provider is re-created (identity change)', () => {
    const created: Array<ReturnType<typeof fakeAwareness>> = [];
    const createProvider = (): PresenceProvider => {
      const clientId = created.length + 1;
      const awareness = fakeAwareness(clientId, new Map<number, FakeState>([[clientId, {}]]));
      created.push(awareness);
      return { awareness, destroy: jest.fn(), askAgain: jest.fn(), on: jest.fn(), off: jest.fn() };
    };
    const { rerender } = renderHook(
      (props: { user: { userId: string; name: string } }) =>
        useProjectPresence({ projectId: 'p', enabled: true, user: props.user, openFileNodeId: 'file-a', createProvider }),
      { initialProps: { user: { userId: 'u', name: 'Me' } } },
    );
    // Identity change re-runs the connect effect → a fresh provider/awareness is created.
    rerender({ user: { userId: 'u', name: 'Me Renamed' } });

    const latest = created.at(-1);
    expect(created.length).toBeGreaterThan(1);
    expect(latest?.setLocalStateField).toHaveBeenCalledWith('openFileNodeId', 'file-a');
  });

  test('republishes openFileNodeId when the viewer opens a different file', () => {
    const states = new Map<number, FakeState>([[1, {}]]);
    const awareness = fakeAwareness(1, states);
    const provider: PresenceProvider = { awareness, destroy: jest.fn(), askAgain: jest.fn(), on: jest.fn(), off: jest.fn() };
    const baseProperties = { projectId: 'p', enabled: true, user: { userId: 'u-local', name: 'Me' }, createProvider: () => provider };
    const { rerender } = renderHook((props: { openFileNodeId: string | null }) => useProjectPresence({ ...baseProperties, openFileNodeId: props.openFileNodeId }), {
      initialProps: { openFileNodeId: 'file-a' as string | null },
    });
    rerender({ openFileNodeId: 'file-b' });
    expect(awareness.setLocalStateField).toHaveBeenCalledWith('openFileNodeId', 'file-b');
  });
});

// cursorLine publish + aggregation (feature 032)
describe('useProjectPresence — cursorLine (feature 032)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  test('publishes cursorLine to awareness after debounce when given a cursor line', async () => {
    const states = new Map<number, FakeState>([[1, {}]]);
    const awareness = fakeAwareness(1, states);
    const provider: PresenceProvider = { awareness, destroy: jest.fn(), askAgain: jest.fn(), on: jest.fn(), off: jest.fn() };
    const baseProperties = { projectId: 'p', enabled: true, user: { userId: 'u', name: 'Me' }, openFileNodeId: 'file-a', createProvider: () => provider };

    const { rerender } = renderHook(
      (props: { cursorLine: number | null }) => useProjectPresence({ ...baseProperties, cursorLine: props.cursorLine }),
      { initialProps: { cursorLine: null as number | null } },
    );
    rerender({ cursorLine: 10 });

    // Not yet (debounced)
    expect(awareness.setLocalStateField).not.toHaveBeenCalledWith('cursorLine', 10);

    // After debounce
    act(() => { jest.advanceTimersByTime(400); });
    expect(awareness.setLocalStateField).toHaveBeenCalledWith('cursorLine', 10);
  });

  test('aggregation includes cursorLine when peer has one', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a', cursorLine: 7 }],
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: null });
    const bea = result.current.get('file-a')?.[0];
    expect(bea).toBeDefined();
    expect((bea as { cursorLine?: number }).cursorLine).toBe(7);
  });

  test('older client without cursorLine still aggregates at file level without crash', () => {
    const states = new Map<number, FakeState>([
      [1, { user: fakeUser('u-local', 'Me'), openFileNodeId: null }],
      [2, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }], // no cursorLine
    ]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: null });
    expect(result.current.get('file-a')).toHaveLength(1);
    // cursorLine may be absent — no crash
    const bea = result.current.get('file-a')?.[0];
    expect(bea).toBeDefined();
  });

  test("moves its awareness to a fresh id when the server says the id is taken, until it unmounts", () => {
    const handlers = new Map<string, Set<(payload?: unknown) => void>>();
    let awareness: Awareness | null = null;
    const provided: { document?: Y.Doc } = {};
    const tell = (payload: string): void => { for (const handler of handlers.get('stateless') ?? []) handler({ payload }); };
    const { unmount } = renderHook(() =>
      useProjectPresence({
        projectId: '550e8400-e29b-41d4-a716-446655440000',
        enabled: true,
        user: { userId: 'u-local', name: 'Me' },
        openFileNodeId: null,
        createProvider: ({ document }) => {
          provided.document = document;
          awareness = new Awareness(document);
          return {
            awareness,
            destroy: jest.fn(),
            askAgain: jest.fn(),
            on: (event, handler) => { handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)); },
            off: (event, handler) => { handlers.get(event)?.delete(handler); },
          };
        },
      }),
    );
    if (!awareness) throw new Error('No provider was created');
    const created: Awareness = awareness;
    const before = created.clientID;

    act(() => { tell(awarenessIdTakenMessage(before)); });

    expect(created.clientID).not.toBe(before);
    // The provider's document carries the id too: the provider syncs and says goodbye under it.
    expect(provided.document?.clientID).toBe(created.clientID);
    expect(created.getLocalState()).toEqual(expect.objectContaining({ user: expect.objectContaining({ userId: 'u-local' }) }));

    unmount();
    expect(handlers.get('stateless')?.size ?? 0).toBe(0);
  });

  test('leaves agents out: they are nobody with a file open, and have their own marks', () => {
    const agent: FakeState = { user: { kind: 'agent', agentName: 'Writer', onBehalfOf: 'Ann', color: 'red' }, openFileNodeId: 'file-a' };
    const states = new Map<number, FakeState>([[2, agent], [3, { user: fakeUser('u-bea', 'Bea'), openFileNodeId: 'file-a' }]]);
    const { result } = render({ states, localClientId: 1, openFileNodeId: null });
    expect(result.current.get('file-a')?.map(({ name }) => name)).toEqual(['Bea']);
  });
});

function join(onProjectEnd?: (end: ProjectEnd) => void) {
  const handlers = new Map<string, (payload?: unknown) => void>();
  const askAgain = jest.fn();
  const urls: string[] = [];
  const provider: PresenceProvider = {
    awareness: fakeAwareness(1, new Map<number, FakeState>()),
    destroy: jest.fn(),
    askAgain,
    on: (event, handler) => { handlers.set(event, handler); },
    off: jest.fn(),
  };
  const { unmount } = renderHook(() =>
    useProjectPresence({
      projectId: 'p', enabled: true, user: { userId: 'u', name: 'Me' }, openFileNodeId: null, onProjectEnd,
      createProvider: ({ url }) => { urls.push(url); return provider; },
    }),
  );
  const receive = (event: string, payload: unknown) => act(async () => { handlers.get(event)?.(payload); });
  return { receive, askAgain, unmount, urls };
}

describe('useProjectPresence in a project that ends for its person', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const ENDED = { event: { code: 1000, reason: COLLAB_PROJECT_DELETED } };
  const REFUSED = { reason: 'Policy Violation' };

  test('says so when the server ends the session with that reason, and only then', async () => {
    const onProjectEnd = jest.fn();
    const { receive } = join(onProjectEnd);
    await receive('close', { event: { code: 1006, reason: '' } });
    expect(onProjectEnd).not.toHaveBeenCalled();
    await receive('close', ENDED);
    expect(onProjectEnd.mock.calls).toEqual([['project-deleted']]);
  });

  test('ends quietly where nobody asked to be told', async () => {
    const { receive } = join();
    await expect(receive('close', ENDED)).resolves.toBeUndefined();
  });

  test.each([
    ['deleted', new ApiError(404, 'NOT_FOUND', 'Project not found'), 'project-deleted'],
    ['closed to them', new ApiError(403, 'FORBIDDEN', 'No'), 'no-access'],
  ])('finds out that it is %s when it is refused, and asks no more', async (_what, error, end) => {
    mockGetProject.mockRejectedValue(error);
    const onProjectEnd = jest.fn();
    const { receive, askAgain } = join(onProjectEnd);
    await receive('authenticationFailed', REFUSED);
    expect(mockGetProject).toHaveBeenCalledWith('p');
    expect(onProjectEnd.mock.calls).toEqual([[end]]);
    jest.advanceTimersByTime(60_000);
    expect(askAgain).not.toHaveBeenCalled();
  });

  test('asks at once what its person may do now when the server says that it changed', async () => {
    const onProjectEnd = jest.fn();
    const { receive, askAgain, urls } = join(onProjectEnd);
    expect(new URL(urls[0]).searchParams.get('user')).toBe('u');
    await receive('close', { event: { code: 1000, reason: COLLAB_ACCESS_CHANGED } });
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(onProjectEnd).not.toHaveBeenCalled();
  });

  test.each([COLLAB_SIGNED_OUT, COLLAB_OTHER_USER])('goes on asking while another sign-in is the reason (%s), until it leaves', async (reason) => {
    const onProjectEnd = jest.fn();
    const { receive, askAgain, unmount } = join(onProjectEnd);
    await receive('authenticationFailed', { reason });
    jest.advanceTimersByTime(20_000);
    expect(askAgain).toHaveBeenCalledTimes(1);
    await receive('authenticationFailed', { reason });
    unmount();
    jest.advanceTimersByTime(60_000);
    expect(askAgain).toHaveBeenCalledTimes(1);
    expect(onProjectEnd).not.toHaveBeenCalled();
  });

  test('leaves a connection that was let in meanwhile alone', async () => {
    mockGetProject.mockResolvedValue({ data: {} });
    const { receive, askAgain } = join();
    await receive('authenticationFailed', REFUSED);
    await receive('authenticated', { scope: 'readonly' });
    jest.advanceTimersByTime(60_000);
    expect(askAgain).not.toHaveBeenCalled();
  });

  test('goes on asking after a refusal for a passing reason while the project goes on', async () => {
    mockGetProject.mockResolvedValue({ data: {} });
    const onProjectEnd = jest.fn();
    const { receive, askAgain, unmount } = join(onProjectEnd);
    for (const times of [1, 2]) {
      await receive('authenticationFailed', REFUSED);
      jest.advanceTimersByTime(60_000);
      expect(askAgain).toHaveBeenCalledTimes(times);
    }
    await receive('authenticationFailed', REFUSED);
    unmount();
    jest.advanceTimersByTime(60_000);
    expect(askAgain).toHaveBeenCalledTimes(2);
    expect(onProjectEnd).not.toHaveBeenCalled();
  });
});
