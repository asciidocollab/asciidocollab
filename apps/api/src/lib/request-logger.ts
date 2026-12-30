import type { FastifyBaseLogger, FastifyRequest } from 'fastify';
import pino, { type DestinationStream } from 'pino';
import type { Logger } from '@asciidocollab/domain';
import { API_LOG_SERIALIZERS } from './log-redaction';

/**
 * Adapts a pino logger to the domain {@link Logger} port.
 *
 * The domain names an error `error`, but pino writes the message and the stack only of one named `err`.
 *
 * @param log - Where the warnings go.
 * @returns A domain Logger backed by it.
 */
function domainLogger(log: Pick<FastifyBaseLogger, 'warn'>): Logger {
  return {
    warn: (message, { error, ...meta } = {}) => log.warn(error === undefined ? meta : { ...meta, err: error }, message),
  };
}

/**
 * Creates the domain logger of work that belongs to no request. Errors are written as in the request log, without the
 * mail addresses they quote.
 *
 * @param name - Names the part of the API in each line.
 * @param destination - Where the lines go; standard output when left out.
 * @returns A domain Logger with a pino logger of its own.
 */
export function backgroundLogger(name: string, destination?: DestinationStream): Logger {
  return domainLogger(pino({ name, serializers: { err: API_LOG_SERIALIZERS.err } }, destination));
}

/**
 * Adapts the per-request Fastify logger to the domain {@link Logger} port, so
 * a best-effort audit/telemetry write that fails inside a domain use case stays
 * observable in the request log instead of being silently swallowed.
 *
 * @param request - The current Fastify request.
 * @returns A domain Logger backed by `request.log`.
 */
export function requestLogger(request: FastifyRequest): Logger {
  return domainLogger(request.log);
}
