import type { FastifyBaseLogger } from 'fastify';
import type { Config } from '../config/schema';

/**
 * Says at the start of a production server that it believes no proxy. The server itself speaks plain HTTP and its
 * session cookie needs HTTPS, so there is a proxy in front, and nothing else tells the administrator to name it.
 *
 * @param config - The settings that the server starts with.
 * @param logger - Where the warning goes.
 */
export function warnWithoutNamedProxy(config: Pick<Config, 'env' | 'api' | 'auth'>, logger: Pick<FastifyBaseLogger, 'warn'>): void {
  if (config.env !== 'production' || config.api.trustProxy !== false || !config.auth.session.secure) return;
  logger.warn(
    'ASCIIDOCOLLAB_API_TRUST_PROXY names no proxy. Behind a reverse proxy, set it to the addresses of the proxy and of the web server: ' +
      'otherwise everybody is signed out after a while, and limits and the audit log take all visitors for one.',
  );
}
