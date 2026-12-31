import type { FastifyRequest } from 'fastify';
import { stdSerializers } from 'pino';
import { AGENT_INTERNAL_SECRET_HEADER } from '@asciidocollab/shared';

/**
 * Request fields the API's logger blanks before anything is written.
 *
 * Covers the session cookie and passwords of browser requests and every credential an agent or the
 * authorization server can carry: the `Authorization` header and the MCP server's secret, and the token, code,
 * verifier and secret parameters of the OAuth endpoints, whether they arrive in a form body or a query.
 */
const AGENT_CREDENTIAL_FIELDS = [
  'refresh_token',
  'access_token',
  'code',
  'code_verifier',
  'client_secret',
] as const;

/**
 * Parameters that carry a secret or a personal detail, by name, in a body or a query string. The
 * consent page's request id stands in for an authorization request, and the text of a search (`q`) can be
 * somebody's address or a passage of a document. `docker/Caddyfile` names the same parameters for the proxy's log.
 */
const SENSITIVE_PARAMETERS: ReadonlySet<string> = new Set([
  'password',
  'currentPassword',
  'newPassword',
  'token',
  'email',
  'accountUsername',
  'requestId',
  'q',
  ...AGENT_CREDENTIAL_FIELDS,
]);

/** What a blanked value reads as, the same text pino's redaction writes. */
const REDACTED = '[Redacted]';

/** Every redaction path handed to pino, in pino's path syntax; the query string is blanked by {@link redactUrl}. */
export const API_LOG_REDACT_PATHS: readonly string[] = [
  'req.headers.cookie',
  'req.headers.authorization',
  `req.headers["${AGENT_INTERNAL_SECRET_HEADER}"]`,
  ...[...SENSITIVE_PARAMETERS].map((field) => `req.body.${field}`),
];

/** Reads a query parameter's name, or null when it is not valid percent-encoding. */
function parameterName(part: string): string | null {
  const raw = part.split('=', 1)[0].replaceAll('+', ' ');
  try {
    return decodeURIComponent(raw);
  } catch {
    return null;
  }
}

/**
 * Blanks the value of every sensitive parameter in a request address's query string, leaving the path
 * and every other parameter as they came. A parameter whose name cannot be decoded is blanked too.
 *
 * @param url - The request's address, path and query.
 * @returns The address with those values replaced by `[Redacted]`.
 */
export function redactUrl(url: string): string {
  const mark = url.indexOf('?');
  if (mark === -1) return url;
  const parts = url
    .slice(mark + 1)
    .split('&')
    .map((part) => {
      const name = parameterName(part);
      if (name !== null && !SENSITIVE_PARAMETERS.has(name)) return part;
      return `${part.split('=', 1)[0]}=${encodeURIComponent(REDACTED)}`;
    });
  return `${url.slice(0, mark)}?${parts.join('&')}`;
}

/**
 * Blanks every word with a mail address in it, except in the lines of a stack that name a place in the code: the
 * paths of installed packages have the same shape.
 *
 * @param text - A message or a stack.
 * @returns The text without mail addresses.
 */
function withoutMailAddresses(text: string): string {
  if (!text.includes('@')) return text;
  const lines = text.split('\n').map((line) => {
    if (line.startsWith('    at ')) return line;
    return line.replaceAll(/\S+/g, (word) => (word.lastIndexOf('@') > 0 ? REDACTED : word));
  });
  return lines.join('\n');
}

/**
 * Copies what an error carries, without the mail addresses. Errors of the database and the mail server can quote the
 * values they were given.
 *
 * @param value - The error as pino writes it, or anything inside it.
 * @param seen - The objects copied so far, so that one that refers to itself ends.
 * @returns The copy, with the same fields.
 */
function loggable<T>(value: T, seen?: Set<unknown>): T;
function loggable(value: unknown, seen = new Set<unknown>()): unknown {
  if (typeof value === 'string') return withoutMailAddresses(value);
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return '[Circular]';
  seen.add(value);
  if (Array.isArray(value)) return value.map((item) => loggable(item, seen));
  if ('toJSON' in value && typeof value.toJSON === 'function') return loggable(value.toJSON(), seen);
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, loggable(item, seen)]));
}

/**
 * Pino serializers for the API's Fastify logger. Fastify's own request serializer writes the address with
 * its query string, which a redaction path cannot reach into, so this one writes the same fields with
 * the sensitive query parameters blanked. Errors are written as pino does, without the mail addresses they quote.
 */
export const API_LOG_SERIALIZERS = {
  /**
   * Writes a request as Fastify does, with its address redacted.
   *
   * @param request - The request being logged.
   * @returns The fields logged for it.
   */
  req(request: FastifyRequest) {
    const version = request.headers['accept-version'];
    return {
      method: request.method,
      url: redactUrl(request.url),
      version: typeof version === 'string' ? version : undefined,
      host: request.host,
      remoteAddress: request.ip,
      remotePort: request.socket?.remotePort,
    };
  },
  /**
   * Writes an error with its message, its stack and those of its causes, without mail addresses.
   *
   * @param error - What was logged as `err`.
   * @returns The fields logged for it.
   */
  err(error: Error): ReturnType<typeof stdSerializers.err> {
    return loggable(stdSerializers.err(error));
  },
};
