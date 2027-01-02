import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import { ApiRights, sessionCookieOf } from '../src/api-rights';

const USER = '990e8400-e29b-41d4-a716-446655440001';
const ROOM = '770e8400-e29b-41d4-a716-446655440001/770e8400-e29b-41d4-a716-446655440002';

describe('the session cookie of a browser', () => {
  it.each([
    ['alone', 'sessionId=abc', 'sessionId=abc'],
    ['among others', 'theme=dark; sessionId=abc.d%2Be; lang=en', 'sessionId=abc.d%2Be'],
    ['twice: the first counts', 'sessionId=first; sessionId=second', 'sessionId=first'],
    ['only in another name', 'oldsessionId=abc; sessionIds=abc', ''],
    ['missing', 'theme=dark', ''],
    ['with no cookies at all', null, ''],
  ])('%s', (_how, cookies, expected) => {
    expect(sessionCookieOf(cookies)).toBe(expected);
  });
});

describe('a question to the API', () => {
  let api: Server;
  let rights: ApiRights;
  const received: IncomingHttpHeaders[] = [];

  beforeAll(async () => {
    api = createServer(({ headers }, response) => {
      received.push(headers);
      response.setHeader('content-type', 'application/json').end(JSON.stringify({ role: 'editor', userId: USER, sessionMsLeft: 1000 }));
    });
    await new Promise<void>((resolve) => { api.listen(0, '127.0.0.1', resolve); });
    const address = api.address();
    const port = typeof address === 'object' ? address?.port : undefined;
    rights = new ApiRights({ apiInternalUrl: `http://127.0.0.1:${port}`, authTimeoutMs: 5000 });
  });

  afterAll(() => new Promise((resolve) => { api.close(resolve); }));

  it('gets the same answer for a new connection and for an open one, however long the other cookies are', async () => {
    for (let length = 15_900; length < 16_500; length += 20) {
      const cookie = `sessionId=abc; filler=${'x'.repeat(length)}`;
      const first = await rights.ask({ room: ROOM, cookie, openedBy: USER });
      const later = await rights.ask({ room: ROOM, cookie, openFor: USER });
      expect([first.kind, later.kind]).toEqual(['granted', 'granted']);
    }
    expect(new Set(received.map(({ cookie }) => cookie))).toEqual(new Set(['sessionId=abc']));
  });
});
