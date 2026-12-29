import type { FastifyInstance } from 'fastify';
import {
  AddIgnoredIssueUseCase,
  ListIgnoredIssuesUseCase,
  FileNodeId,
  PermissionDeniedError,
  ProjectId,
  UserId,
} from '@asciidocollab/domain';
import { ignoredIssueSchema, type IgnoredIssueDto, type IgnoredIssueListDto } from '@asciidocollab/shared';
import { getAuthenticatedUserId } from '../../plugins/require-auth';

/**
 * Registers the endpoints for the grammar issues a user ignored:
 *  - `GET /api/projects/:projectId/ignored-issues` lists the caller's own, for every file of the project.
 *  - `POST /api/documents/:documentId/ignored-issues` adds one; adding it again changes nothing.
 *
 * The owner is always the signed-in user, and the use cases check that they are a member. Neither route
 * is rate limited: both need a session, are cheap, and each user's records in a project are limited.
 */
export async function ignoredIssuesRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { projectId: string } }>(
    '/api/projects/:projectId/ignored-issues',
    {
      schema: {
        params: { type: 'object', required: ['projectId'], properties: { projectId: { type: 'string' } } },
      },
    },
    async (request, reply) => {
      const useCase = new ListIgnoredIssuesUseCase(
        request.server.repos.ignoredIssue,
        request.server.repos.projectMember,
      );
      const result = await useCase.execute(
        UserId.create(getAuthenticatedUserId(request)),
        ProjectId.create(request.params.projectId),
      );
      if (!result.success) {
        return reply.status(403).send({ error: { code: 'FORBIDDEN', message: result.error.message } });
      }
      const data: IgnoredIssueListDto = {
        issues: result.value.map((issue) => ({ documentId: issue.documentId.value, ...issue.content })),
      };
      return reply.status(200).send({ data });
    },
  );

  app.post<{ Params: { documentId: string }; Body: unknown }>(
    '/api/documents/:documentId/ignored-issues',
    {
      schema: {
        params: { type: 'object', required: ['documentId'], properties: { documentId: { type: 'string' } } },
        body: { type: 'object' },
      },
    },
    async (request, reply) => {
      const parsed = ignoredIssueSchema.safeParse(request.body);
      if (!parsed.success) {
        // Names the field and the rule it broke, never the words that were sent.
        return reply.status(400).send({ error: { code: 'ValidationFailed', message: parsed.error.message } });
      }
      const useCase = new AddIgnoredIssueUseCase(
        request.server.repos.ignoredIssue,
        request.server.repos.fileNode,
        request.server.repos.projectMember,
      );
      const documentId = FileNodeId.create(request.params.documentId);
      const result = await useCase.execute(UserId.create(getAuthenticatedUserId(request)), documentId, parsed.data);
      if (!result.success) {
        if (result.error instanceof PermissionDeniedError) {
          return reply.status(403).send({ error: { code: 'FORBIDDEN', message: result.error.message } });
        }
        return reply.status(500).send({ error: { code: 'INTERNAL_ERROR', message: 'Failed to save the ignored issue' } });
      }
      const data: IgnoredIssueDto = { documentId: documentId.value, ...parsed.data };
      return reply.status(201).send({ data });
    },
  );
}
