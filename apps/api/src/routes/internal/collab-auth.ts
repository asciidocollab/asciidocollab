import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { YjsStateId, UserId, ProjectId, AuthorizeCollabConnectionUseCase, AuthorizeProjectPresenceUseCase } from '@asciidocollab/domain';
import {
  COLLAB_AUTH_DOCUMENT_PATH,
  COLLAB_AUTH_PRESENCE_PATH,
  type CollabDocumentAuthResponse,
  type CollabPresenceAuthResponse,
} from '@asciidocollab/shared';
import { RepeatedDenials } from '@asciidocollab/infrastructure';
import { logAuthorizationDenial } from '../audit-log-denial';
import { hasVerifiedEmail } from '../../plugins/require-email-verified';
import { sendGitOperationInProgressError } from '../../lib/git-write-lock';

const uuidProperty = { type: 'string', format: 'uuid' } as const;

/**
 * Registers the internal collaboration auth endpoints, split by resource so each has a single
 * responsibility and a typed response. Document rooms authorize by membership, document ownership,
 * and role; presence rooms authorize by project membership only (read-only awareness). Both ask for a
 * verified email address first, as every route for signed-in people does. Query params are UUID-validated by the JSON schema, so the handlers receive well-formed ids.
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

  /** Returns the id of a signed-in user who may use their account, or answers 401 or 403 and returns null. */
  const requireSessionUserId = async (request: FastifyRequest, reply: FastifyReply, resource: string): Promise<string | null> => {
    const { userId } = request.session;
    if (!userId) {
      reply.status(401).send({ error: 'Unauthorized' });
      return null;
    }
    if (await hasVerifiedEmail(request)) return userId;
    logDenial(request, userId, resource, 'email_not_verified');
    reply.status(403).send({ error: 'Forbidden' });
    return null;
  };

  // Document room → { role, userId }
  app.get<{ Querystring: { projectId: string; yjsStateId: string } }>(
    COLLAB_AUTH_DOCUMENT_PATH,
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['projectId', 'yjsStateId'],
          properties: { projectId: uuidProperty, yjsStateId: uuidProperty },
        },
      },
    },
    async (request, reply) => {
      const { projectId, yjsStateId } = request.query;
      const resource = `document:${projectId}/${yjsStateId}`;
      const userId = await requireSessionUserId(request, reply, resource);
      if (!userId) return reply;

      const useCase = new AuthorizeCollabConnectionUseCase(
        request.server.repos.projectMember,
        request.server.repos.fileNode,
        request.server.repos.document,
        request.server.repos.gitOperation,
      );
      const result = await useCase.execute(UserId.create(userId), ProjectId.create(projectId), YjsStateId.create(yjsStateId));
      if (!result.success) {
        logDenial(request, userId, resource, result.error.reason);
        if (result.error.reason === 'git_operation_in_progress') return sendGitOperationInProgressError(reply);
        return reply.status(403).send({ error: 'Forbidden' });
      }
      denials.granted(`${userId}|${resource}`);
      return reply.status(200).send({ role: result.value.role, userId } satisfies CollabDocumentAuthResponse);
    },
  );

  // Presence room → { userId }
  app.get<{ Querystring: { projectId: string } }>(
    COLLAB_AUTH_PRESENCE_PATH,
    {
      schema: {
        querystring: {
          type: 'object',
          required: ['projectId'],
          properties: { projectId: uuidProperty },
        },
      },
    },
    async (request, reply) => {
      const { projectId } = request.query;
      const resource = `presence:${projectId}`;
      const userId = await requireSessionUserId(request, reply, resource);
      if (!userId) return reply;

      const useCase = new AuthorizeProjectPresenceUseCase(request.server.repos.projectMember);
      const result = await useCase.execute(UserId.create(userId), ProjectId.create(projectId));
      if (!result.success) {
        logDenial(request, userId, resource, result.error.reason);
        return reply.status(403).send({ error: 'Forbidden' });
      }
      denials.granted(`${userId}|${resource}`);
      return reply.status(200).send({ userId } satisfies CollabPresenceAuthResponse);
    },
  );
}
