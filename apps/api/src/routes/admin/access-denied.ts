import { randomUUID } from 'crypto';
import type { FastifyInstance } from 'fastify';
import { AuditLog, AuditLogId, UserId } from '@asciidocollab/domain';
import { limitPerPerson } from '../../lib/limit-per-person';
import { requireAuth, getAuthenticatedUserId } from '../../plugins/require-auth';

/** Longest page address a report may name; those of this application are far shorter. */
const RESOURCE_MAX_LENGTH = 500;

/**
 * Registers `POST /admin/access-denied`: the web server reports that somebody opened an administration page
 * without being an administrator. Each report is an audit entry, so its size and number are limited.
 *
 * @param app - The verified-session scope the route joins.
 */
export async function accessDeniedRoute(app: FastifyInstance): Promise<void> {
  app.post<{ Body: { resource: string } }>('/admin/access-denied', {
    config: { rateLimit: limitPerPerson(app.config.admin.accessDenied) },
    preHandler: requireAuth,
    schema: {
      body: {
        type: 'object',
        required: ['resource'],
        properties: {
          resource: { type: 'string', maxLength: RESOURCE_MAX_LENGTH },
        },
        additionalProperties: false,
      },
    },
  }, async (request, reply) => {
    const userId = UserId.create(getAuthenticatedUserId(request));
    const { resource } = request.body;

    await request.server.repos.auditLog.save(
      new AuditLog(
        AuditLogId.create(randomUUID()),
        userId,
        null,
        'UNAUTHORIZED_PAGE_ACCESS',
        'PAGE',
        resource,
      ),
    );

    return reply.status(204).send();
  });
}
