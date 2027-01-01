import fp from 'fastify-plugin';
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, RouteOptions } from 'fastify';
import { refuseForeignLoad } from './refuse-embedded-load';

/**
 * Gives every route that is read under a limit a guard that runs before the limit counts, unless it has one of
 * its own. Any web page can make its visitors' browsers load our addresses, and would use up their allowance.
 *
 * @param route - The route being registered.
 */
function guardLimitedRead(route: RouteOptions): void {
  const isRead = [route.method].flat().some((method) => method === 'GET' || method === 'HEAD');
  if (isRead && route.config?.rateLimit && route.onRequest === undefined) route.onRequest = refuseForeignLoad;
}

async function rateLimitPlugin(app: FastifyInstance): Promise<void> {
  // Before the limiter, which puts its own hook behind those the route has.
  app.addHook('onRoute', guardLimitedRead);
  await app.register(rateLimit, {
    global: false,
  });
}

export const rateLimitPluginWrapped = fp(rateLimitPlugin, {
  name: 'rate-limit-plugin',
});
