import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { YjsStateId, UserId, ProjectId, AuthorizeCollabConnectionUseCase, AuthorizeProjectPresenceUseCase } from '@asciidocollab/domain';
import {
  COLLAB_AUTH_DOCUMENT_PATH,
  COLLAB_AUTH_PRESENCE_PATH,
  COLLAB_OTHER_USER,
  type CollabDocumentAuthResponse,
  type CollabPresenceAuthResponse,
} from '@asciidocollab/shared';
import { RepeatedDenials } from '@asciidocollab/infrastructure';
import { logAuthorizationDenial } from '../audit-log-denial';
import { hasVerifiedEmail } from '../../plugins/require-email-verified';
import { sendGitOperationInProgressError } from '../../lib/git-write-lock';

const uuidProperty = { type: 'string', format: 'uuid' } as const;

/** What is asked about, next to the room. */
interface ConnectionQuery {
  /** The person of a connection that is open already, when it is asked again what they may do. */
  openFor?: string;
  /** The person the page of a new connection was opened by, as far as it says so. */
  openedBy?: string;
}

/** The person a request is about. */
interface Asked {
  /** Who it is. */
  readonly userId: string;
  /** See `sessionMsLeft` of the answers. */
  readonly sessionMsLeft: number | null;
}

/** How long the session of a request lasts if nobody uses it again, in milliseconds. The plugin counts from now on. */
function msLeftOf({ cookie, storedUntil }: FastifyRequest['session']): number {
  return storedUntil === undefined ? cookie.maxAge ?? 0 : storedUntil - Date.now();
}

/**
 * Registers the internal collaboration auth endpoints, split by resource so each has a single
 * responsibility and a typed response. Document rooms authorize by membership, document ownership,
 * and role; presence rooms authorize by project membership only (read-only awareness). Both ask for a
 * verified email address first, as every route for signed-in people does. Query params are UUID-validated by the JSON schema, so the handlers receive well-formed ids.
 *
 * A connection that is open is asked about again with `openFor`, naming its person: their access may have changed, or
 * their session ended. That does not count as using the session, and git does not end such a connection, so it is not
 * refused while git is at work.
 *
 * These run on the internal server (loopback plus optional mTLS), so that trust boundary is the
 * primary protection and the routes are intentionally not rate-limited, consistent with the other
 * internal routes. The collab server's per-user connect-rate limit runs after the auth hook, so it
 * bounds established connections rather than the rate of these auth calls.
 */
export async function collabAuthRoute(app: FastifyInstance): Promise<void> {
  // A refused browser asks again every few seconds; only the first denial is worth a warning.
  const denials = new RepeatedDenials();
  const logDenial = (request: FastifyRequest, actor: string, resource: string, reason: string): void => {
    logAuthorizationDenial(request.log, { actor, resource, reason }, denials.isRepeat(`${actor}|${resource}`, reason));
  };

  /**
   * Finds out whom a request is about: a signed-in user who may use their account, or the person of an open
   * connection. Answers 401 or 403 and returns null when it is nobody.
   */
  const findPerson = async (
    request: FastifyRequest<{ Querystring: ConnectionQuery }>,
    reply: FastifyReply,
    resource: string,
  ): Promise<Asked | null> => {
    const { userId } = request.session;
    const { openFor, openedBy } = request.query;
    if (openFor !== undefined) return { userId: openFor, sessionMsLeft: userId === openFor ? msLeftOf(request.session) : null };
    if (!userId) {
      reply.status(401).send({ error: 'Unauthorized' });
      return null;
    }
    // Said before anything about what they may do: the page is not theirs, and waits for its own person.
    if (openedBy !== undefined && openedBy !== userId) {
      logDenial(request, userId, resource, COLLAB_OTHER_USER);
      reply.status(403).send({ error: COLLAB_OTHER_USER });
      return null;
    }
    if (await hasVerifiedEmail(request)) {
      const { rolling } = request.server.config.auth.session.cookie;
      // Opening something is using the app, so it lets the session last longer, as any other request does.
      if (rolling) await request.session.save();
      return { userId, sessionMsLeft: rolling ? request.session.cookie.maxAge ?? 0 : msLeftOf(request.session) };
    }
    logDenial(request, userId, resource, 'email_not_verified');
    reply.status(403).send({ error: 'Forbidden' });
    return null;
  };

  // Document room → { role, userId }
  app.get<{ Querystring: ConnectionQuery & { projectId: string; yjsStateId: string } }>(
    COLLAB_AUTH_DOCUMENT_PATH,
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['projectId', 'yjsStateId'],
          properties: { projectId: uuidProperty, yjsStateId: uuidProperty, openFor: uuidProperty, openedBy: uuidProperty },
        },
      },
    },
    async (request, reply) => {
      const { projectId, yjsStateId, openFor } = request.query;
      const resource = `document:${projectId}/${yjsStateId}`;
      const person = await findPerson(request, reply, resource);
      if (!person) return reply;
      const { userId } = person;

      const useCase = new AuthorizeCollabConnectionUseCase(
        request.server.repos.projectMember,
        request.server.repos.fileNode,
        request.server.repos.document,
        request.server.repos.gitOperation,
      );
      const result = await useCase.execute(UserId.create(userId), ProjectId.create(projectId), YjsStateId.create(yjsStateId), { isOpen: openFor !== undefined });
      if (!result.success) {
        logDenial(request, userId, resource, result.error.reason);
        if (result.error.reason === 'git_operation_in_progress') return sendGitOperationInProgressError(reply);
        return reply.status(403).send({ error: 'Forbidden' });
      }
      denials.granted(`${userId}|${resource}`);
      return reply.status(200).send({ role: result.value.role, ...person } satisfies CollabDocumentAuthResponse);
    },
  );

  // Presence room → { userId }
  app.get<{ Querystring: ConnectionQuery & { projectId: string } }>(
    COLLAB_AUTH_PRESENCE_PATH,
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['projectId'],
          properties: { projectId: uuidProperty, openFor: uuidProperty, openedBy: uuidProperty },
        },
      },
    },
    async (request, reply) => {
      const { projectId } = request.query;
      const resource = `presence:${projectId}`;
      const person = await findPerson(request, reply, resource);
      if (!person) return reply;
      const { userId } = person;

      const useCase = new AuthorizeProjectPresenceUseCase(request.server.repos.projectMember);
      const result = await useCase.execute(UserId.create(userId), ProjectId.create(projectId));
      if (!result.success) {
        logDenial(request, userId, resource, result.error.reason);
        return reply.status(403).send({ error: 'Forbidden' });
      }
      denials.granted(`${userId}|${resource}`);
      return reply.status(200).send({ ...person } satisfies CollabPresenceAuthResponse);
    },
  );
}
