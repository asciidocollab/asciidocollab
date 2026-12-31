import type { FastifyInstance } from 'fastify';
import { FindUsersToAddUseCase, ProjectId, UserId } from '@asciidocollab/domain';
import type { UserSearchResultDto } from '@asciidocollab/shared';
import { limitPerPerson } from '../../lib/limit-per-person';
import { requestContextFrom } from '../../lib/request-context';
import { requestLogger } from '../../lib/request-logger';
import { UUID_V4 } from '../../lib/uuid-v4';
import { getAuthenticatedUserId } from '../../plugins/require-auth';

/** Longest text a search takes: the longest address there is. */
const TEXT_MAX_LENGTH = 254;

/**
 * Registers `GET /api/users/search?q=&projectId=`: an owner looks for somebody to add to that project. A name
 * matches by any part of it, an address only as a whole, and the answer shows addresses masked.
 *
 * @param app - The verified-session scope the route joins.
 */
export async function usersSearchRoute(app: FastifyInstance): Promise<void> {
  app.get<{ Querystring: { q: string; projectId: string } }>('/api/users/search', {
    config: { rateLimit: limitPerPerson(app.config.auth.userSearch) },
    schema: {
      querystring: {
        type: 'object',
        required: ['q', 'projectId'],
        properties: {
          // Two characters at least, not counting blanks around them.
          q: { type: 'string', maxLength: TEXT_MAX_LENGTH, pattern: String.raw`\S.*\S` },
          projectId: { type: 'string', pattern: UUID_V4.source },
        },
      },
    },
  }, async (request, reply) => {
    const { repos } = request.server;
    const useCase = new FindUsersToAddUseCase(
      repos.user,
      repos.projectMember,
      repos.auditLog,
      app.config.auth.emailVerification,
      requestLogger(request),
    );
    const found = await useCase.execute({
      actorId: UserId.create(getAuthenticatedUserId(request)),
      projectId: ProjectId.create(request.query.projectId),
      text: request.query.q.trim(),
      context: requestContextFrom(request),
    });
    if (!found.success) {
      return reply.status(403).send({ error: { code: 'FORBIDDEN', message: found.error.message } });
    }

    const users: UserSearchResultDto[] = found.value.map((user) => ({
      userId: user.id.value,
      displayName: user.displayName,
      maskedEmail: user.email.masked,
    }));
    return reply.status(200).send({ data: { users } });
  });
}
