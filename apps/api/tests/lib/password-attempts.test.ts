import Fastify from 'fastify';
import { InvalidPasswordError, PasswordReuseError, type DomainError, type Result } from '@asciidocollab/domain';
import { PasswordAttempts, withPasswordAttempt } from '../../src/lib/password-attempts';

const WINDOW = 60_000;
const WRONG: Result<string, DomainError> = { success: false, error: new InvalidPasswordError('not right') };
const RIGHT: Result<string, DomainError> = { success: true, value: 'done' };
const REFUSED: Result<string, DomainError> = { success: false, error: new PasswordReuseError('used before') };

/** What entering a password leads to. */
type Work = () => Promise<Result<string, DomainError>>;

const wrong: Work = async () => WRONG;
const right: Work = async () => RIGHT;

/** Work that ends when the test says so. */
function pending() {
  const settlers: Array<(result: Result<string, DomainError>) => void> = [];
  const result = new Promise<Result<string, DomainError>>((resolve) => { settlers.push(resolve); });
  const settle = (outcome: Result<string, DomainError>) => { for (const resolve of settlers) resolve(outcome); };
  return { work: () => result, settle };
}

/** A server with two routes that take a password, and two wrong ones per session; it keeps the sessions that ended. */
function serverWith(destroy: (id: string) => Promise<void> = async () => {}) {
  const ended: string[] = [];
  const works: Work[] = [];
  const app = Fastify();
  app.decorate('passwordAttempts', new PasswordAttempts({ rateLimitMax: 2, rateLimitWindow: WINDOW }));
  app.addHook('onRequest', async (request) => {
    const sessionId = String(request.headers['x-session']);
    Object.assign(request, {
      session: {
        sessionId,
        destroy: async () => {
          await destroy(sessionId);
          if (!ended.includes(sessionId)) ended.push(sessionId);
        },
      },
    });
  });
  for (const url of ['/one', '/other']) {
    app.post(url, async (request, reply) => {
      const result = await withPasswordAttempt(request, reply, works[Number(request.headers['x-work'])]);
      return reply.status(result.success ? 200 : 400).send();
    });
  }
  const enter = async (session: string, work: Work, url = '/one') => {
    const index = works.push(work) - 1;
    const response = await app.inject({ method: 'POST', url, headers: { 'x-session': session, 'x-work': String(index) } });
    return response.statusCode;
  };
  return { app, ended, enter };
}

afterEach(() => jest.restoreAllMocks());

describe('withPasswordAttempt', () => {
  it('ends the session with the wrong password that uses up the last attempt, and no other session', async () => {
    const { ended, enter } = serverWith();
    expect(await enter('stolen', wrong)).toBe(400);
    expect(ended).toEqual([]);

    expect(await enter('stolen', wrong)).toBe(400);

    expect(ended).toEqual(['stolen']);
    expect(await enter('stolen', right)).toBe(429);
    expect(await enter('own', wrong)).toBe(400);
    expect(ended).toEqual(['stolen']);
  });

  it('counts the wrong passwords of a session together, whichever route takes them', async () => {
    const { ended, enter } = serverWith();
    await enter('stolen', wrong, '/one');
    await enter('stolen', wrong, '/other');

    expect(ended).toEqual(['stolen']);
  });

  it.each<[string, Work, number]>([
    ['a right password', right, 200],
    ['another refusal', async () => REFUSED, 400],
    ['a failure', async () => { throw new Error('database down'); }, 500],
  ])('does not count %s', async (_what, work, status) => {
    const { ended, enter } = serverWith();
    await enter('own', wrong);

    for (let count = 0; count < 4; count += 1) expect(await enter('own', work)).toBe(status);

    expect(ended).toEqual([]);
    await enter('own', wrong);
    expect(ended).toEqual(['own']);
  });

  it('refuses attempts beyond the limit while others are being checked, and ends no session for that', async () => {
    const { ended, enter } = serverWith();
    const [first, second] = [pending(), pending()];
    const running = [enter('own', first.work), enter('own', second.work)];
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(await enter('own', right)).toBe(429);

    first.settle(RIGHT);
    second.settle(RIGHT);
    expect(await Promise.all(running)).toEqual([200, 200]);
    expect(ended).toEqual([]);
    expect(await enter('own', right)).toBe(200);
  });

  it('checks no more wrong passwords than allowed when they arrive together', async () => {
    const { ended, enter } = serverWith();

    const statuses = await Promise.all(Array.from({ length: 5 }, () => enter('stolen', wrong)));

    expect(statuses.filter((status) => status === 400)).toHaveLength(2);
    expect(ended).toEqual(['stolen']);
  });

  it('goes on refusing when the session cannot be ended', async () => {
    const { enter } = serverWith(async () => { throw new Error('database down'); });
    await enter('stolen', wrong);

    expect(await enter('stolen', wrong)).toBe(400);

    expect(await enter('stolen', right)).toBe(429);
  });

  it('ends the session on the next attempt when it could not be ended before', async () => {
    let isDown = true;
    const { ended, enter } = serverWith(async () => { if (isDown) throw new Error('database down'); });
    await enter('stolen', wrong);
    await enter('stolen', wrong);
    expect(ended).toEqual([]);
    isDown = false;

    expect(await enter('stolen', right)).toBe(429);

    expect(ended).toEqual(['stolen']);
  });

  it('says when to try again, and counts from the start after that', async () => {
    const { app, ended, enter } = serverWith(async () => { throw new Error('database down'); });
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    await enter('own', wrong);
    await enter('own', wrong);
    now.mockReturnValue(1_000_000 + WINDOW - 20_000);

    const refused = await app.inject({ method: 'POST', url: '/one', headers: { 'x-session': 'own' } });

    expect(refused.statusCode).toBe(429);
    expect(refused.headers['retry-after']).toBe('20');
    now.mockReturnValue(1_000_000 + WINDOW);
    expect(await enter('own', wrong)).toBe(400);
    expect(await enter('own', right)).toBe(200);
    expect(ended).toEqual([]);
  });

  it('leaves the count of a new window alone when an attempt of the last one ends', async () => {
    const { ended, enter } = serverWith();
    const now = jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const late = pending();
    const running = enter('own', late.work);
    await new Promise((resolve) => setTimeout(resolve, 50));
    now.mockReturnValue(1_000_000 + WINDOW);
    await enter('own', wrong);

    late.settle(RIGHT);
    await running;

    await enter('own', wrong);
    expect(ended).toEqual(['own']);
  });
});
