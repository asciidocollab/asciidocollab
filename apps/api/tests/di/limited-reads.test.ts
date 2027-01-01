import { buildServer, registerAllRoutes } from '../../src/index';
import { setupTestEnvironment } from '../helpers/test-environment';

const ID = '550e8400-e29b-41d4-a716-446655440002';

/** What a browser says of an image on a page, and of a link that a person opened, as from a mail. */
const IMAGE = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' };
/** What Firefox says of a link whose target a person saves, here one of our own page. */
const SAVED_LINK = { 'sec-fetch-site': 'same-origin', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'empty' };
const SCRIPT = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'cors', 'sec-fetch-dest': 'empty', origin: 'https://other.example.com' };
const OPENED_LINK = { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };

/**
 * The limit of a route counts a request before anything else looks at it. Any page on the web can hold images
 * of our addresses, so a route that counted those would let it use up what everyone behind an address has.
 */
describe('reading a route that has a limit', () => {
  let app: Awaited<ReturnType<typeof buildServer>>;
  const limited: { url: string; max: number }[] = [];

  const webAddress = process.env.ASCIIDOCOLLAB_API_FRONTEND_URL;

  beforeAll(async () => {
    setupTestEnvironment();
    process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = 'https://docs.example.test';
    app = await buildServer();
    app.addHook('onRoute', ({ method, url, config }) => {
      const limit = config?.rateLimit;
      if ([method].flat().includes('GET') && typeof limit === 'object' && typeof limit.max === 'number') {
        limited.push({ url: url.replaceAll(/:\w+/g, ID), max: limit.max });
      }
    });
    await registerAllRoutes(app);
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    if (webAddress === undefined) delete process.env.ASCIIDOCOLLAB_API_FRONTEND_URL;
    else process.env.ASCIIDOCOLLAB_API_FRONTEND_URL = webAddress;
  });

  /** The status of a read, and how many more the limit of the route allows after it. */
  const read = async (url: string, headers: Record<string, string>, host = 'docs.example.test') => {
    const { statusCode, headers: answered } = await app.inject({ method: 'GET', url, headers: { host, ...headers } });
    return { url, status: statusCode, isCounted: answered['x-ratelimit-remaining'] !== undefined };
  };

  it('refuses an image of it, on every such route, and does not count it', async () => {
    expect(limited.length).toBeGreaterThan(15);
    for (const { url, max } of limited) {
      for (const method of ['GET', 'HEAD'] as const) {
        const refused = await app.inject({ method, url, headers: IMAGE });
        expect({ method, url, status: refused.statusCode }).toEqual({ method, url, status: 403 });
      }
      const read = await app.inject({ method: 'GET', url });
      expect({ url, left: read.headers['x-ratelimit-remaining'] }).toEqual({ url, left: String(max - 1) });
    }
  });

  it('lets our own page save what a link leads to, on every such route that is no page', async () => {
    for (const { url } of limited.filter((route) => !/oauth/.test(route.url))) {
      expect(await read(url, SAVED_LINK)).toMatchObject({ url, isCounted: true });
    }
  });

  describe.each([`/projects/${ID}/download`, `/projects/${ID}/files/${ID}/download`])('the download %s', (url) => {
    const FROM_A_NEIGHBOUR = { ...SAVED_LINK, 'sec-fetch-site': 'same-site' };

    it('can be saved from a link of the web app when the API has an address of its own', async () => {
      expect(await read(url, FROM_A_NEIGHBOUR, 'api.example.test')).toEqual({ url, status: 401, isCounted: true });
      expect(await read(url, FROM_A_NEIGHBOUR, 'docs.example.test:4000')).toEqual({ url, status: 401, isCounted: true });
    });

    it('is not counted for a neighbour when the web app and the API share one address', async () => {
      expect(await read(url, FROM_A_NEIGHBOUR)).toEqual({ url, status: 403, isCounted: false });
      const named = { ...FROM_A_NEIGHBOUR, 'x-forwarded-host': 'api.example.test' };
      expect(await read(url, named)).toEqual({ url, status: 403, isCounted: false });
    });

    it.each([
      ['a script of another site', SCRIPT],
      ['a script of another site that reads nothing', { ...SAVED_LINK, 'sec-fetch-site': 'cross-site' }],
      ['a script of a neighbour', { ...SCRIPT, 'sec-fetch-site': 'same-site' }],
      ['an image of a neighbour', { ...IMAGE, 'sec-fetch-site': 'same-site' }],
      ['an image in our own page', { ...IMAGE, 'sec-fetch-site': 'same-origin' }],
    ])('is not counted for %s', async (_name, headers) => {
      expect(await read(url, headers)).toEqual({ url, status: 403, isCounted: false });
    });
  });

  it('does not count a script of another site for the page that a git provider sends people to', async () => {
    const url = '/api/git/oauth/github/callback?code=a&state=b';
    expect(await read(url, SCRIPT)).toEqual({ url, status: 403, isCounted: false });
    expect(await read(url, {})).toEqual({ url, status: 302, isCounted: true });
  });

  it('opens it from a link on another site', async () => {
    for (const url of [`/projects/${ID}/download`, `/projects/${ID}/files/${ID}/download`]) {
      const response = await app.inject({ method: 'GET', url, headers: OPENED_LINK });
      // Past the guard: the person is asked to sign in.
      expect({ url, status: response.statusCode }).toEqual({ url, status: 401 });
    }
    const callback = await app.inject({ method: 'GET', url: '/api/git/oauth/github/callback?code=a&state=b', headers: { ...OPENED_LINK, origin: 'null' } });
    expect(callback.statusCode).toBe(302);
  });
});
