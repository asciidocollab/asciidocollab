import type { FastifyReply, FastifyRequest } from 'fastify';
import { corsOriginsOf } from './cors';
import { allowedOriginOf } from './origin-check';

/** What a browser says a request is for when a script or a person made it, not an element of a page. */
const OWN_DESTINATIONS: ReadonlySet<string> = new Set(['empty', 'document']);

function refuse(reply: FastifyReply, code: string, message: string): FastifyReply {
  return reply.status(403).header('cache-control', 'no-store').send({ error: { code, message } });
}

/**
 * Tells whether a request comes from the person or the browser itself, such as a typed address, a bookmark or a
 * download that is tried again. No page can make a browser say so, whatever else the request looks like.
 *
 * @param request - The arriving request.
 * @returns Whether the browser says that no site made the request.
 */
function comesFromNoPage(request: FastifyRequest): boolean {
  return request.headers['sec-fetch-site'] === 'none';
}

/**
 * Tells whether a request is for a page of its own that a person sees. A client that does not say what its request is
 * for gets the benefit of the doubt.
 *
 * @param request - The arriving request.
 * @returns False for anything that a browser loads into another page, a script's request included.
 */
export function opensPage(request: FastifyRequest): boolean {
  const { 'sec-fetch-dest': destination } = request.headers;
  return comesFromNoPage(request) || destination === undefined || destination === 'document';
}

/**
 * Refuses, on a route that people are sent to, every request that does not open it as a page.
 *
 * @param request - The arriving request.
 * @param reply - Fastify reply the refusal is sent on.
 * @returns The sent refusal, or nothing for a request to go on with.
 */
export async function refuseUnseenLoad(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  return opensPage(request) ? undefined : refuse(reply, 'EMBEDDED_LOAD', 'This address only works when it is opened as a page of its own');
}

/**
 * Refuses what an image, frame, script element or blind `no-cors` fetch loads, on a route with a limit per address.
 * Any web page can make its visitors' browsers send those, so counting them would let it spend the allowance of
 * everyone behind the visitor's address. Give it as the route's own `onRequest`, which runs before the limit counts.
 * A request without the browser's `Sec-Fetch` headers passes and is counted.
 *
 * @param request - The arriving request.
 * @param reply - Fastify reply the refusal is sent on.
 * @returns The sent refusal, or nothing for a request to go on with.
 */
export async function refuseEmbeddedLoad(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  if (comesFromNoPage(request)) return undefined;
  const { 'sec-fetch-dest': destination, 'sec-fetch-mode': mode } = request.headers;
  const embedded = typeof destination === 'string' && !OWN_DESTINATIONS.has(destination);
  if (!embedded && mode !== 'no-cors') return undefined;
  return refuse(reply, 'EMBEDDED_LOAD', 'This address cannot be loaded as part of a page');
}

/**
 * Tells whether a browser saves what a link leads to, without opening it. Firefox says of that what it says of a
 * script's blind `fetch`, so only the site of the page tells the two apart.
 *
 * @param request - The arriving request.
 * @param site - How near the page with the link has to be.
 * @returns Whether the request is such a one from there.
 */
function savesLinkFrom(request: FastifyRequest, site: 'same-origin' | 'same-site'): boolean {
  const { origin, 'sec-fetch-site': from, 'sec-fetch-dest': destination } = request.headers;
  return origin === undefined && from === site && destination === 'empty';
}

/**
 * Refuses, on a route only our own pages read, what `refuseEmbeddedLoad` refuses and also a `fetch` by a page of an
 * origin that may not call the API, whose answer that page could not read but whose count would be spent. A request
 * without an `Origin` passes: a browser sends none when a page reads its own origin.
 *
 * @param request - The arriving request.
 * @param reply - Fastify reply the refusal is sent on.
 * @returns The sent refusal, or nothing for a request to go on with.
 */
export async function refuseForeignLoad(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  if (comesFromNoPage(request) || savesLinkFrom(request, 'same-origin')) return undefined;
  const { origin } = request.headers;
  const allowed = allowedOriginOf(request.server);
  if (origin === undefined || allowed === null || origin === allowed || corsOriginsOf(request.server).includes(origin)) {
    return refuseEmbeddedLoad(request, reply);
  }
  return refuse(reply, 'FORBIDDEN_ORIGIN', 'Request origin not permitted');
}

/**
 * Tells whether the API has an address of its own, and not that of the web app.
 *
 * @param request - The arriving request. `X-Forwarded-Host` counts only from a proxy that the server trusts.
 * @returns Whether the two differ; false while no web address is configured.
 */
function hasOwnAddress(request: FastifyRequest): boolean {
  const webAddress = allowedOriginOf(request.server);
  return webAddress !== null && new URL(webAddress).host !== request.host;
}

/**
 * Refuses, on a route that our pages link to as a download, what `refuseForeignLoad` refuses. The link may also be
 * saved when the API has an address of its own beside that of the web app. No header tells it apart there from a blind
 * `fetch` by another page of the same site, so that one is counted too.
 *
 * @param request - The arriving request.
 * @param reply - Fastify reply the refusal is sent on.
 * @returns The sent refusal, or nothing for a request to go on with.
 */
export async function refuseForeignDownload(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply | undefined> {
  return hasOwnAddress(request) && savesLinkFrom(request, 'same-site') ? undefined : refuseForeignLoad(request, reply);
}
