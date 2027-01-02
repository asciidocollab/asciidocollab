import type { Extension } from '@hocuspocus/server';
import { COLLAB_ACCESS_CHANGED, COLLAB_OTHER_USER, COLLAB_SIGNED_OUT, presenceRoomName } from '@asciidocollab/shared';
import { pino } from 'pino';
import { ApiRights } from '../../src/api-rights';
import { AuthHookExtension } from '../../src/extensions/auth-hook';
import { OpenConnectionsExtension } from '../../src/extensions/open-connections';
import { openProject } from '../helpers/open-project';
import { waitUntil } from '../helpers/wait-until';

const ANNA = '990e8400-e29b-41d4-a716-446655440001';
const BEN = '990e8400-e29b-41d4-a716-446655440002';
const HOUR_MS = 3_600_000;

type Role = 'editor' | 'observer';

/** What the API knows: who has which role, and which cookie belongs to whom until when. */
class Api {
  readonly roles = new Map<string, Role>([[ANNA, 'editor'], [BEN, 'editor']]);
  readonly signIns = new Map<string, { userId: string; endsAt: number }>();
  readonly questions: URL[] = [];
  /** Replaces every answer while it is set. */
  answerInstead: (() => Promise<Response>) | null = null;
  /** Runs once a question has its answer and before that arrives. */
  beforeAnswer: () => Promise<void> = async () => {};

  readonly fetch: typeof globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    this.questions.push(url);
    if (this.answerInstead) return this.answerInstead();
    const signIn = this.signIns.get(new Headers(init?.headers).get('cookie') ?? '');
    const isSignedIn = signIn !== undefined && signIn.endsAt > Date.now();
    const userId = url.searchParams.get('openFor') ?? (isSignedIn ? signIn.userId : null);
    if (userId === null) return new Response('{}', { status: 401 });
    const openedBy = url.searchParams.get('openedBy') ?? userId;
    if (openedBy !== userId) return Response.json({ error: COLLAB_OTHER_USER }, { status: 403 });
    const role = this.roles.get(userId);
    const sessionMsLeft = isSignedIn && signIn.userId === userId ? signIn.endsAt - Date.now() : null;
    const isPresence = url.pathname.endsWith('/presence');
    const answer = role === undefined
      ? new Response('{}', { status: 403 })
      : Response.json({ userId, sessionMsLeft, ...(!isPresence && { role }) });
    await this.beforeAnswer();
    return answer;
  };

  signIn(userId: string, cookie: string): string {
    this.signIns.set(cookie, { userId, endsAt: Date.now() + HOUR_MS });
    return cookie;
  }
}

/** A project that asks the API, with what it logs. */
async function projectAskingTheApi(alsoRuns: Extension[] = []) {
  const api = new Api();
  const logger = pino({ level: 'silent' });
  jest.spyOn(logger, 'info');
  jest.spyOn(logger, 'warn');
  const howToAsk = { apiInternalUrl: 'http://api', authTimeoutMs: 1000, fetch: api.fetch };
  const connections = new OpenConnectionsExtension({
    hocuspocus: () => project.server.hocuspocus,
    rights: new ApiRights(howToAsk),
    logger,
    askAgainMs: 20,
  });
  const project = await openProject([new AuthHookExtension({ ...howToAsk, logger }), ...alsoRuns, connections]);
  return { ...project, api, logger, connections, presenceRoom: presenceRoomName(project.projectId.value) };
}

type Joined = ReturnType<Awaited<ReturnType<typeof openProject>>['join']>;

const textOf = ({ provider }: Joined) => provider.document.getText('codemirror');
const isSynced = (...all: Joined[]) => () => all.every(({ provider }) => provider.synced);

/** Waits until the clock shows another time than now. */
const nextMillisecond = () => {
  const now = Date.now();
  return waitUntil(() => Date.now() > now);
};

/** The server's side of everybody in the document. */
const connectionsOf = ({ server, roomName }: Awaited<ReturnType<typeof projectAskingTheApi>>) =>
  server.hocuspocus.documents.get(roomName)?.getConnections() ?? [];

describe('open connections and what the API allows', () => {
  let project: Awaited<ReturnType<typeof projectAskingTheApi>>;
  let annas: string;
  let bens: string;
  let runsOutWhenConnected: boolean;

  beforeEach(async () => {
    runsOutWhenConnected = false;
    project = await projectAskingTheApi([{
      async connected({ context }) {
        if (runsOutWhenConnected) context.sessionEndsAt = Date.now() - 1;
      },
    }]);
    annas = project.api.signIn(ANNA, 'sessionId=anna');
    bens = project.api.signIn(BEN, 'sessionId=ben');
  });

  afterEach(async () => { await project.close(); });

  /** Ends a sign-in by time alone: the end that the API named last is over. */
  const letRunOut = (cookie: string) => {
    for (const connection of connectionsOf(project)) {
      if (connection.request.headers.get('cookie') === cookie) connection.context.sessionEndsAt = Date.now() - 1;
    }
    project.api.signIns.delete(cookie);
  };

  const inProject = (userId: string) => ({ userId, projectId: project.projectId.value });

  it('ends the document and the presence of a person without access, keeps what they typed, and leaves others in', async () => {
    const anna = project.join(project.roomName, { cookie: annas });
    const annaHere = project.join(project.presenceRoom, { cookie: annas });
    const ben = project.join(project.roomName, { cookie: bens });
    await waitUntil(isSynced(anna, annaHere, ben));
    textOf(anna).insert(0, 'typed before. ');
    await waitUntil(() => textOf(ben).toString().startsWith('typed before. '));

    project.api.roles.delete(ANNA);
    expect(await project.connections.check(inProject(ANNA))).toBe(2);

    await waitUntil(() => anna.ends.length > 0 && annaHere.ends.length > 0);
    expect([anna.ends, annaHere.ends, ben.ends]).toEqual([[COLLAB_ACCESS_CHANGED], [COLLAB_ACCESS_CHANGED], []]);
    textOf(anna).insert(0, 'typed after. ');
    textOf(ben).insert(0, 'Ben goes on. ');
    await waitUntil(() => !ben.provider.hasUnsyncedChanges);
    expect(textOf(ben).toString()).toMatch(/^Ben goes on\. typed before\. /);
    expect(project.logger.info).toHaveBeenCalledWith({ ended: 2 }, expect.any(String));
  });

  it.each<[Role, Role]>([['editor', 'observer'], ['observer', 'editor']])('lets a person who was %s go on as %s', async (before, after) => {
    project.api.roles.set(ANNA, before);
    const first = project.join(project.roomName, { cookie: annas });
    const here = project.join(project.presenceRoom, { cookie: annas });
    await waitUntil(isSynced(first, here));

    project.api.roles.set(ANNA, after);
    await project.connections.check(inProject(ANNA));
    await waitUntil(() => first.ends.length > 0);
    expect(here.ends).toEqual([]);

    const again = project.join(project.roomName, { cookie: annas });
    const ben = project.join(project.roomName, { cookie: bens });
    await waitUntil(isSynced(again, ben));
    expect(again.provider.authorizedScope).toBe(after === 'editor' ? 'read-write' : 'readonly');
  });

  it('asks nothing about other projects, other people or other changes, and ends nothing that is still allowed', async () => {
    const anna = project.join(project.roomName, { cookie: annas });
    const annaToo = project.join(project.roomName, { cookie: annas });
    const ben = project.join(project.roomName, { cookie: bens });
    await waitUntil(isSynced(anna, annaToo, ben));
    project.api.questions.length = 0;

    expect(await project.connections.check({ userId: ANNA, projectId: '880e8400-e29b-41d4-a716-446655440003' })).toBe(0);
    expect(project.api.questions).toEqual([]);

    expect(await project.connections.check(inProject(ANNA))).toBe(0);
    expect(project.api.questions.map((url) => url.searchParams.get('openFor'))).toEqual([ANNA]);
    expect([anna.ends, annaToo.ends, ben.ends]).toEqual([[], [], []]);
  });

  it('ends what was opened with a sign-in that ended, and leaves the browser that is still signed in', async () => {
    const elsewhere = project.api.signIn(ANNA, 'sessionId=anna-elsewhere');
    const here = project.join(project.roomName, { cookie: annas });
    const there = project.join(project.roomName, { cookie: elsewhere });
    await waitUntil(isSynced(here, there));

    project.api.signIns.delete(elsewhere);
    expect(await project.connections.check({ userId: ANNA })).toBe(1);

    await waitUntil(() => there.ends.length > 0);
    expect(here.ends).toEqual([]);
  });

  describe('when the sign-ins of a person are ended', () => {
    it('ends what was opened with one that had run out before', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      const annaHere = project.join(project.presenceRoom, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, annaHere, ben));
      letRunOut(annas);
      letRunOut(bens);

      expect(await project.connections.check({ userId: ANNA })).toBe(2);
      await waitUntil(() => anna.ends.length > 0 && annaHere.ends.length > 0);
      expect(await project.connections.checkAll()).toBe(0);
      expect(ben.ends).toEqual([]);
    });

    it.each([
      ['soon after', async () => {}],
      ['in a later round', async () => { await project.connections.checkAll(); await project.connections.checkAll(); }],
    ])('ends it %s when the API could not be reached at first', async (_when, meanwhile) => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      letRunOut(annas);
      project.api.answerInstead = async () => new Response('{}', { status: 503 });
      expect(await project.connections.check({ userId: ANNA })).toBe(0);
      await meanwhile();
      expect(anna.ends).toEqual([]);

      project.api.answerInstead = null;
      await waitUntil(() => anna.ends.length > 0);
    });

    it('ends a connection that was being made, also when its sign-in runs out meanwhile', async () => {
      project.api.beforeAnswer = async () => {
        project.api.beforeAnswer = async () => {};
        await nextMillisecond();
        project.api.signIns.delete(annas);
        await project.connections.check({ userId: ANNA });
      };
      runsOutWhenConnected = true;
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(() => anna.ends.length > 0);
      expect(anna.ends).toEqual([COLLAB_ACCESS_CHANGED]);
    });

    it('leaves the browser that is still signed in, and later lets its sign-in run out', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      expect(await project.connections.check({ userId: ANNA })).toBe(0);
      letRunOut(annas);
      expect(await project.connections.checkAll()).toBe(0);
    });

    it('is not misled by an answer from before', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      const late = Promise.withResolvers<void>();
      project.api.beforeAnswer = () => late.promise;
      const round = project.connections.checkAll();
      await waitUntil(() => project.api.questions.length > 1);
      await nextMillisecond();

      project.api.answerInstead = async () => new Response('{}', { status: 503 });
      expect(await project.connections.check({ userId: ANNA })).toBe(0);
      late.resolve();
      expect(await round).toBe(0);
      letRunOut(annas);
      project.api.answerInstead = null;
      await waitUntil(() => anna.ends.length > 0);
    });
  });

  describe('in the regular round', () => {
    it('finds a changed role, a lost access and an ended sign-in that nobody told of', async () => {
      const elsewhere = project.api.signIn(ANNA, 'sessionId=anna-elsewhere');
      const changed = project.join(project.roomName, { cookie: annas });
      const signedOut = project.join(project.presenceRoom, { cookie: elsewhere });
      const removed = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(changed, signedOut, removed));
      expect(await project.connections.checkAll()).toBe(0);

      project.api.roles.set(ANNA, 'observer');
      project.api.signIns.delete(elsewhere);
      project.api.roles.delete(BEN);
      expect(await project.connections.checkAll()).toBe(3);
      await waitUntil(() => [changed, signedOut, removed].every(({ ends }) => ends.length > 0));
    });

    it('leaves a connection whose sign-in ran out, in a round and when a membership changed, until its person loses access', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      letRunOut(annas);
      expect(await project.connections.checkAll()).toBe(0);
      expect(await project.connections.check(inProject(ANNA))).toBe(0);

      project.api.roles.delete(ANNA);
      expect(await project.connections.checkAll()).toBe(1);
    });

    it('leaves a connection whose sign-in runs out while the question is on its way', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      const endsAt = Date.now() + 50;
      for (const connection of connectionsOf(project)) connection.context.sessionEndsAt = endsAt;
      project.api.signIns.delete(annas);
      project.api.beforeAnswer = async () => { await waitUntil(() => Date.now() > endsAt); };
      expect(await project.connections.checkAll()).toBe(0);
    });

    it('asks once more, soon, when the API can not be reached, and ends nothing before it has an answer', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      project.api.roles.delete(ANNA);
      project.api.answerInstead = async () => { throw new TypeError('connection refused'); };

      expect(await project.connections.checkAll()).toBe(0);
      expect(project.logger.warn).toHaveBeenCalledWith({ unanswered: 2, reasons: ['auth_unreachable'] }, expect.any(String));
      project.api.answerInstead = null;
      await waitUntil(() => anna.ends.length > 0);
      expect(ben.ends).toEqual([]);
    });

    it('asks only once more, and no more about a connection that is gone by then', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      project.api.answerInstead = async () => new Response('{}', { status: 503 });
      project.api.questions.length = 0;
      await project.connections.checkAll();
      ben.provider.destroy();
      await waitUntil(() => connectionsOf(project).length === 1 && project.api.questions.length > 2);
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(project.api.questions.map((url) => url.searchParams.get('openFor')).toSorted()).toEqual([ANNA, ANNA, BEN]);
    });

    it('goes on with the others while one question stays without an answer', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      const late = Promise.withResolvers<void>();
      project.api.beforeAnswer = async () => { project.api.beforeAnswer = async () => {}; await late.promise; };
      project.api.roles.delete(BEN);
      const round = project.connections.checkAll();
      await waitUntil(() => ben.ends.length > 0);
      late.resolve();
      expect(await round).toBe(1);
    });

    it('asks a few questions at once at most, and one for all tabs of a browser', async () => {
      const tabs = Array.from({ length: 3 }, (_, index) => project.join(project.roomName, { cookie: `${annas}; theme=${index}` }));
      const browsers = Array.from({ length: 8 }, (_, index) => {
        const cookie = project.api.signIn(ANNA, `sessionId=anna-${index}`);
        return project.join(project.roomName, { cookie });
      });
      await waitUntil(isSynced(...tabs, ...browsers));
      project.api.questions.length = 0;
      let onTheirWay = 0;
      let most = 0;
      project.api.beforeAnswer = async () => {
        onTheirWay += 1;
        most = Math.max(most, onTheirWay);
        await new Promise((resolve) => setTimeout(resolve, 5));
        onTheirWay -= 1;
      };
      expect(await project.connections.check(inProject(ANNA))).toBe(0);
      expect(project.api.questions).toHaveLength(9);
      expect(most).toBe(4);
    });

    it.each([400, 404, 431])('ends a connection whose question is refused with %i, as asking again would be', async (status) => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      project.api.answerInstead = async () => new Response('{}', { status });
      expect(await project.connections.checkAll()).toBe(1);
    });

    it.each([
      ['an error', () => new Response('{}', { status: 500 })],
      ['a request that took too long', () => new Response('{}', { status: 408 })],
      ['too many requests', () => new Response('{}', { status: 429 })],
      ['git being at work', () => new Response('{}', { status: 409 })],
      ['no JSON', () => new Response('<html>')],
      ['JSON that names nobody', () => Response.json({ role: 'editor' })],
      ['JSON with another role', () => Response.json({ userId: ANNA, role: 'owner' })],
    ])('ends nothing after %s, and goes on to the next question', async (_what, answer) => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      project.api.answerInstead = async () => answer();
      project.api.questions.length = 0;
      expect(await project.connections.checkAll()).toBe(0);
      expect(project.api.questions).toHaveLength(2);
    });
  });

  /** Holds back every message of the document until it is let go. */
  async function withHeldMessages() {
    const gate = Promise.withResolvers<void>();
    const held = { isOn: false };
    const waiting = { count: 0 };
    await project.close();
    project = await projectAskingTheApi([{
      async beforeHandleMessage() {
        if (!held.isOn) return;
        waiting.count += 1;
        await gate.promise;
      },
    }]);
    const cookie = project.api.signIn(ANNA, 'sessionId=anna');
    const ben = project.join(project.roomName, { cookie: project.api.signIn(BEN, 'sessionId=ben') });
    const anna = project.join(project.roomName, { cookie });
    await waitUntil(isSynced(anna, ben));
    held.isOn = true;
    textOf(anna).insert(0, 'first. ');
    textOf(anna).insert(0, 'second. ');
    await waitUntil(() => waiting.count > 0);
    const text = () => project.server.hocuspocus.documents.get(project.roomName)?.getText('codemirror').toString() ?? '';
    const letGo = () => { held.isOn = false; gate.resolve(); };
    return { anna, text, letGo };
  }

  describe('what is still waiting to be handled', () => {
    it('is left out once a connection was ended here, and stays with the browser', async () => {
      const { anna, text, letGo } = await withHeldMessages();
      project.api.roles.delete(ANNA);
      expect(await project.connections.check(inProject(ANNA))).toBe(1);
      letGo();
      await waitUntil(() => anna.ends.length > 0);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(text()).not.toContain('second');
      expect(textOf(anna).toString()).toMatch(/^second\. first\. /);
      expect(anna.provider.hasUnsyncedChanges).toBe(true);
    });

    it('is taken when the browser leaves by itself', async () => {
      const { anna, text, letGo } = await withHeldMessages();
      const connections = connectionsOf(project).length;
      anna.provider.configuration.websocketProvider.destroy();
      await waitUntil(() => connectionsOf(project).length === connections - 1);
      letGo();
      await waitUntil(() => text().startsWith('second. first. '));
    });
  });

  it.each([[0], [1], [2]])('asks again about a connection that was being made while the access changed, %i rounds ago', async (rounds) => {
    project.api.beforeAnswer = async () => {
      project.api.beforeAnswer = async () => {};
      project.api.roles.delete(ANNA);
      await project.connections.check(inProject(ANNA));
      for (let round = 0; round < rounds; round += 1) await project.connections.checkAll();
    };
    const anna = project.join(project.roomName, { cookie: annas });
    await waitUntil(isSynced(anna));
    await waitUntil(() => anna.ends.length > 0);
    expect(anna.ends).toEqual([COLLAB_ACCESS_CHANGED]);
  });

  describe('a page that connects', () => {
    it('is told that the browser is not signed in', async () => {
      const nobody = project.join(project.roomName, { cookie: 'sessionId=gone', user: ANNA });
      await waitUntil(() => nobody.refusals.length > 0);
      expect(nobody.refusals).toEqual([COLLAB_SIGNED_OUT]);
    });

    it.each([['a member', true], ['no member', false]])('is told that the browser is signed in as another person, who is %s, and sends nothing in that name', async (_who, isMember) => {
      if (!isMember) project.api.roles.delete(ANNA);
      const ben = project.join(project.roomName, { cookie: bens, user: BEN });
      const bensPage = project.join(project.roomName, { cookie: annas, user: BEN });
      textOf(bensPage).insert(0, 'written by Ben');
      await waitUntil(() => ben.provider.synced && bensPage.refusals.length > 0);
      expect(bensPage.refusals).toEqual([COLLAB_OTHER_USER]);
      expect(textOf(ben).toString()).not.toContain('written by Ben');
    });
  });
});
