import type { FastifyInstance } from 'fastify';

/** What a route that checks a password passes to `@fastify/rate-limit`. */
export interface SignInRateLimit {
  /** Most attempts per window. */
  readonly max: number;
  /** The window, in milliseconds. */
  readonly timeWindow: number;
}

/**
 * Builds the rate limit of a route that checks a password, from the configured sign-in limit. Each route
 * counts its own attempts: the in-process store of `@fastify/rate-limit` keeps one counter per route.
 *
 * @param app - Carries the configuration.
 * @returns The route's rate-limit configuration.
 */
export function signInRateLimit(app: FastifyInstance): SignInRateLimit {
  return {
    max: app.config.auth.login.rateLimitMax,
    timeWindow: app.config.auth.login.rateLimitWindow,
  };
}
