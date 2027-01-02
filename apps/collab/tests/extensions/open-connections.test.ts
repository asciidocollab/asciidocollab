import type { Extension } from '@hocuspocus/server';
import { COLLAB_ACCESS_CHANGED, COLLAB_OTHER_USER, COLLAB_SIGNED_OUT, presenceRoomName } from '@asciidocollab/shared';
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
  const logger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  const howToAsk = { apiInternalUrl: 'http://api', authTimeoutMs: 1000, fetch: api.fetch };
  const connections = new OpenConnectionsExtension({
    hocuspocus: () => project.server.hocuspocus,
    rights: new ApiRights(howToAsk),
    logger,
  });
  const project = await openProject([new AuthHookExtension({ ...howToAsk, logger: logger as never }), ...alsoRuns, connections]);
  return { ...project, api, logger, connections, presenceRoom: presenceRoomName(project.projectId.value) };
}

type Joined = ReturnType<Awaited<ReturnType<typeof openProject>>['join']>;

const textOf = ({ provider }: Joined) => provider.document.getText('codemirror');
const isSynced = (...all: Joined[]) => () => all.every(({ provider }) => provider.synced);

describe('open connections and what the API allows', () => {
  let project: Awaited<ReturnType<typeof projectAskingTheApi>>;
  let annas: string;
  let bens: string;

  beforeEach(async () => {
    project = await projectAskingTheApi();
    annas = project.api.signIn(ANNA, 'sessionId=anna');
    bens = project.api.signIn(BEN, 'sessionId=ben');
  });

  afterEach(async () => { await project.close(); });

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
    expect(project.logger.info).toHaveBeenCalledWith(expect.objectContaining({ actor: ANNA, ended: 1 }), expect.any(String));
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

    it('leaves a connection whose sign-in ran out, until its person loses access', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      // The API named this end when the connection was made; it is over now.
      for (const connection of project.server.hocuspocus.documents.get(project.roomName)?.getConnections() ?? []) {
        connection.context.sessionEndsAt = Date.now() - 1;
      }
      project.api.signIns.delete(annas);
      expect(await project.connections.checkAll()).toBe(0);
      expect(await project.connections.check(inProject(ANNA))).toBe(0);

      project.api.roles.delete(ANNA);
      expect(await project.connections.checkAll()).toBe(1);
    });

    it('ends a connection whose sign-in ran out once the sign-ins of its person are ended', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      await waitUntil(isSynced(anna));
      for (const connection of project.server.hocuspocus.documents.get(project.roomName)?.getConnections() ?? []) {
        connection.context.sessionEndsAt = Date.now() - 1;
      }
      project.api.signIns.delete(annas);
      expect(await project.connections.check({ userId: ANNA })).toBe(1);
    });

    it('stops at the first question the API can not be reached for, ends nothing, and finds the change later', async () => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      project.api.roles.delete(ANNA);
      project.api.answerInstead = async () => { throw new TypeError('connection refused'); };
      project.api.questions.length = 0;

      expect(await project.connections.checkAll()).toBe(0);
      expect(project.api.questions).toHaveLength(1);
      expect(project.logger.warn).toHaveBeenCalledWith(expect.objectContaining({ reason: 'auth_unreachable' }), expect.any(String));

      project.api.answerInstead = null;
      expect(await project.connections.checkAll()).toBe(1);
    });

    it.each([
      ['an error', () => new Response('{}', { status: 500 })],
      ['git being at work', () => new Response('{}', { status: 409 })],
      ['no JSON', () => new Response('<html>')],
      ['JSON that names nobody', () => Response.json({ role: 'editor' })],
      ['JSON with another role', () => Response.json({ userId: ANNA, role: 'owner' })],
    ])('goes on to the next question after %s', async (_what, answer) => {
      const anna = project.join(project.roomName, { cookie: annas });
      const ben = project.join(project.roomName, { cookie: bens });
      await waitUntil(isSynced(anna, ben));
      project.api.answerInstead = async () => answer();
      project.api.questions.length = 0;
      expect(await project.connections.checkAll()).toBe(0);
      expect(project.api.questions).toHaveLength(2);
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
    // After two rounds it is the next round that finds it.
    if (rounds === 2) expect(await project.connections.checkAll()).toBe(1);
    await waitUntil(() => anna.ends.length > 0);
    expect(anna.ends).toEqual([COLLAB_ACCESS_CHANGED]);
  });

  describe('a page that connects', () => {
    it('is told that the browser is not signed in', async () => {
      const nobody = project.join(project.roomName, { cookie: 'sessionId=gone', user: ANNA });
      await waitUntil(() => nobody.refusals.length > 0);
      expect(nobody.refusals).toEqual([COLLAB_SIGNED_OUT]);
    });

    it('is told that the browser is signed in as another person, and sends nothing in that name', async () => {
      const ben = project.join(project.roomName, { cookie: bens, user: BEN });
      const annasPage = project.join(project.roomName, { cookie: bens, user: ANNA });
      textOf(annasPage).insert(0, 'written by Anna');
      await waitUntil(() => ben.provider.synced && annasPage.refusals.length > 0);
      expect(annasPage.refusals).toEqual([COLLAB_OTHER_USER]);
      expect(textOf(ben).toString()).not.toContain('written by Anna');
    });
  });
});
