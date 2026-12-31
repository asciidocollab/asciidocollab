import type { FastifyRequest } from 'fastify';
import { addressKey } from './client-address';
import '../types/session';

/** A configured number of requests per window. */
export interface ConfiguredLimit {
  /** Most requests per window. */
  readonly rateLimitMax: number;
  /** The window, in milliseconds. */
  readonly rateLimitWindow: number;
}

/** What a route passes to `@fastify/rate-limit` to count each person on their own. */
export interface PersonRateLimit {
  /** Most requests per window. */
  readonly max: number;
  /** The window, in milliseconds. */
  readonly timeWindow: number;
  /**
   * Tells under which key a request is counted.
   *
   * @param request - The request to count.
   * @returns The signed-in person, or the address when nobody is signed in.
   */
  readonly keyGenerator: (request: FastifyRequest) => string;
}

/**
 * Builds the rate limit of a route that counts per signed-in person: people behind one address do not use up
 * each other's requests, and changing the address gives nobody new ones.
 *
 * @param limit - The configured numbers.
 * @returns The route's rate-limit configuration.
 */
export function limitPerPerson(limit: ConfiguredLimit): PersonRateLimit {
  return {
    max: limit.rateLimitMax,
    timeWindow: limit.rateLimitWindow,
    keyGenerator: ({ session, ip }) => (session.userId === undefined ? `address:${addressKey(ip)}` : `person:${session.userId}`),
  };
}
