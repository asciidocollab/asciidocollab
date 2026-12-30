import Fastify, { type FastifyRequest } from 'fastify';
import { API_LOG_REDACT_PATHS, API_LOG_SERIALIZERS } from '../../src/lib/log-redaction';
import { backgroundLogger, requestLogger } from '../../src/lib/request-logger';

/** Runs one injected request and hands back the Fastify request object it was served with. */
async function captureRequest(): Promise<FastifyRequest> {
  const app = Fastify();
  const seen: FastifyRequest[] = [];
  app.get('/probe', async (request, reply) => {
    seen.push(request);
    return reply.status(200).send({ ok: true });
  });
  await app.inject({ method: 'GET', url: '/probe' });
  await app.close();
  if (seen.length === 0) throw new Error('the probe route never ran');
  return seen[0];
}

/** What a domain warning looks like in the log of a server that logs as the API does. */
async function loggedAs(meta: Record<string, unknown>): Promise<Record<string, unknown>> {
  const lines: string[] = [];
  const app = Fastify({
    logger: {
      level: 'warn',
      redact: [...API_LOG_REDACT_PATHS],
      serializers: API_LOG_SERIALIZERS,
      stream: { write: (line: string) => void lines.push(line) },
    },
  });
  app.get('/probe', async (request) => {
    requestLogger(request).warn('something failed', meta);
    return {};
  });
  await app.inject({ method: 'GET', url: '/probe' });
  await app.close();
  return JSON.parse(lines[0]);
}

describe('backgroundLogger', () => {
  it('writes the message and the stack of an error under its name, without mail addresses', () => {
    const lines: string[] = [];
    const logger = backgroundLogger('agents', { write: (line: string) => void lines.push(line) });

    logger.warn('could not tell the owner', { grantId: 'g-1', error: new Error('refused <ana@example.com>') });
    logger.warn('no details');

    expect(lines.map((line) => JSON.parse(line))).toEqual([
      expect.objectContaining({
        name: 'agents',
        msg: 'could not tell the owner',
        grantId: 'g-1',
        err: expect.objectContaining({ message: 'refused [Redacted]', stack: expect.stringContaining(__filename) }),
      }),
      expect.objectContaining({ name: 'agents', msg: 'no details' }),
    ]);
  });
});

describe('requestLogger', () => {
  it('writes the message and the stack of an error, with the other fields', async () => {
    const error = new Error('database down', { cause: new Error('no route to host') });

    const logged = await loggedAs({ what: 'sessions', error });

    expect(logged).toMatchObject({
      msg: 'something failed',
      what: 'sessions',
      err: { type: 'Error', message: 'database down: no route to host', stack: expect.stringContaining(__filename) },
    });
    expect(logged).not.toHaveProperty('error');
  });

  it('writes the name of an error as it is', async () => {
    expect(await loggedAs({ error: 'NotFoundError' })).toMatchObject({ err: 'NotFoundError' });
    expect(await loggedAs({ error: 'no mail to ana@example.com' })).toMatchObject({ err: 'no mail to [Redacted]' });
  });

  it('writes no mail address that an error carries, wherever it is', async () => {
    const error = Object.assign(
      new Error('Invalid value:\n  identifier: "ana@example.com",', { cause: new Error('refused <ben@example.com>') }),
      { rejected: ['cleo@example.com'], meta: { target: { email: 'dan@example.com' }, attempts: 2 }, code: 'E1' },
    );

    const logged = await loggedAs({ error });

    expect(JSON.stringify(logged)).not.toContain('example.com');
    expect(logged).toMatchObject({
      err: {
        message: 'Invalid value:\n  identifier: [Redacted] refused [Redacted]',
        stack: expect.stringContaining(__filename),
        rejected: ['[Redacted]'],
        meta: { target: { email: '[Redacted]' }, attempts: 2 },
        code: 'E1',
      },
    });
  });

  it('writes an error that refers to itself', async () => {
    const request: Record<string, unknown> = { at: new Date(0) };
    request.itself = request;
    const error = Object.assign(new Error('loop'), { request });

    expect(await loggedAs({ error })).toMatchObject({
      err: { message: 'loop', request: { at: '1970-01-01T00:00:00.000Z', itself: '[Circular]' } },
    });
  });

  it('forwards the message and the supplied metadata to the request log', async () => {
    const request = await captureRequest();
    const warn = jest.spyOn(request.log, 'warn').mockImplementation(() => {});

    requestLogger(request).warn('audit write failed', { projectId: 'p-1' });

    expect(warn).toHaveBeenCalledWith({ projectId: 'p-1' }, 'audit write failed');
  });

  it('substitutes an empty metadata object when the caller omits it', async () => {
    const request = await captureRequest();
    const warn = jest.spyOn(request.log, 'warn').mockImplementation(() => {});

    requestLogger(request).warn('audit write failed');

    expect(warn).toHaveBeenCalledWith({}, 'audit write failed');
  });
});
