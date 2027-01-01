import Fastify from 'fastify';
import { refuseEmbeddedLoad, refuseForeignDownload, refuseForeignLoad, refuseUnseenLoad } from '../../src/plugins/refuse-embedded-load';
import { decorateApp } from '../helpers/decorate-app';

/**
 * Reads a guarded route of a server configured for one web address.
 *
 * @param frontendUrl - The configured address of the web app.
 * @param origin - The `Origin` the browser sends, or undefined for none.
 * @param corsOrigins - The other origins that may call the API, as they are configured.
 * @returns The status code.
 */
async function read(frontendUrl: string, origin?: string, corsOrigins = ''): Promise<number> {
  const app = Fastify();
  decorateApp(app, 'config', { api: { frontendUrl, corsOrigins } });
  app.get('/count', { onRequest: refuseForeignLoad }, async () => ({ count: 0 }));
  const response = await app.inject({ method: 'GET', url: '/count', headers: { 'sec-fetch-mode': 'cors', ...(origin === undefined ? {} : { origin }) } });
  await app.close();
  return response.statusCode;
}

describe('refuseForeignLoad', () => {
  it.each([
    ['web and API on one address, where a read names no origin', 'https://docs.example.test', undefined],
    ['the web app on another port in development', 'http://localhost:3000', 'http://localhost:3000'],
    ['the web app on another port in the browser tests', 'http://localhost:3100', 'http://localhost:3100'],
  ])('lets our own page read: %s', async (_setup, frontendUrl, origin) => {
    expect(await read(frontendUrl, origin)).toBe(200);
  });

  it.each(['https://evil.example', 'http://localhost:3001', 'null'])('refuses a page of %s', async (origin) => {
    expect(await read('http://localhost:3000', origin)).toBe(403);
  });

  it('lets the other origins that may call the API read', async () => {
    const others = 'https://intranet.example.test, https://wiki.example.test';
    expect(await read('https://docs.example.test', 'https://wiki.example.test', others)).toBe(200);
    expect(await read('https://docs.example.test', 'https://evil.example', others)).toBe(403);
  });

  it('checks no origin while no web address is configured, as for changes', async () => {
    expect(await read('https://asciidocollab.example.com', 'http://localhost:3000')).toBe(200);
  });
});

/** What a browser says of a request: from which site, in which mode, and for what. */
function load(site: string, mode: string, destination: string, more: Record<string, string> = {}): Record<string, string> {
  return { 'sec-fetch-site': site, 'sec-fetch-mode': mode, 'sec-fetch-dest': destination, ...more };
}

describe('each guard, for what a browser says of a request', () => {
  const WEB = 'https://docs.example.test';
  const OTHER = { origin: 'https://other.example' };

  /** The routes that answer: a page people are sent to, a public one, one of our pages, a download, and that with an API of its own address. */
  const ALL = 'page public own download separate';

  it.each([
    // The person, not a page: no page can make a browser say `none`.
    ['a typed address, a bookmark, a link from a mail program, view source', load('none', 'navigate', 'document'), ALL],
    ['a download that is tried again or goes on, reader mode, the download of an extension', load('none', 'no-cors', 'empty'), ALL],
    ['a request of an extension', load('none', 'cors', 'empty', { origin: 'moz-extension://one' }), ALL],
    // Our own page.
    ['a link of our page, also in a new tab', load('same-origin', 'navigate', 'document'), ALL],
    ['a link of our page that is saved', load('same-origin', 'no-cors', 'empty'), 'own download separate'],
    ['a fetch or an event stream of our page', load('same-origin', 'cors', 'empty'), 'public own download separate'],
    ['an image in our page', load('same-origin', 'no-cors', 'image'), ''],
    ['a frame in our page', load('same-origin', 'navigate', 'iframe'), ''],
    // A page of the same site: the web app, when the API has an address of its own, or a neighbour.
    ['a link of the same site', load('same-site', 'navigate', 'document'), ALL],
    ['a link of the same site that is saved, or a blind fetch', load('same-site', 'no-cors', 'empty'), 'separate'],
    ['a fetch of the web app beside the API', load('same-site', 'cors', 'empty', { origin: WEB }), 'public own download separate'],
    ['a fetch of a neighbour', load('same-site', 'cors', 'empty', OTHER), 'public'],
    ['an image in a page of the same site', load('same-site', 'no-cors', 'image'), ''],
    // Any other page.
    ['a link of another site, also in a new tab', load('cross-site', 'navigate', 'document'), ALL],
    ['a link of another site that is saved, a prefetch, or a blind fetch', load('cross-site', 'no-cors', 'empty'), ''],
    ['a fetch of another site', load('cross-site', 'cors', 'empty', OTHER), 'public'],
    ['an image in another site', load('cross-site', 'no-cors', 'image'), ''],
    ['a script element of another site', load('cross-site', 'no-cors', 'script'), ''],
    ['a frame in another site', load('cross-site', 'navigate', 'iframe'), ''],
    // No such headers.
    ['a program, or a browser that says nothing', {}, ALL],
    ['a fetch of another site in such a browser', OTHER, 'page public'],
  ])('%s', async (_case, headers, answering) => {
    const app = Fastify();
    decorateApp(app, 'config', { api: { frontendUrl: WEB, corsOrigins: '' } });
    const guards = { page: refuseUnseenLoad, public: refuseEmbeddedLoad, own: refuseForeignLoad, download: refuseForeignDownload };
    for (const [name, onRequest] of Object.entries(guards)) app.get(`/${name}`, { onRequest }, async () => 'read');

    const answered: string[] = [];
    for (const [name, url, host] of [
      ...Object.keys(guards).map((guard) => [guard, `/${guard}`, 'docs.example.test']),
      ['separate', '/download', 'api.example.test'],
    ]) {
      const { statusCode } = await app.inject({ method: 'GET', url, headers: { host, ...headers } });
      if (statusCode === 200) answered.push(name);
    }
    await app.close();
    expect(answered.join(' ')).toBe(answering);
  });
});
