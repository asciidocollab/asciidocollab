import type { FastifyInstance } from 'fastify';
import { FileNodeId, ProjectId } from '@asciidocollab/domain';
import {
  PROBLEM_RESPONSES,
  UNTRUSTED_TEXT_SCHEMA,
  UUID,
  agentReadRequest,
  markUntrusted,
  notModified,
  problemResponse,
  sendAgentError,
} from './agent-http';

/** JSON schema of a line span. */
const LINES_SCHEMA = {
  type: 'object',
  required: ['from', 'to'],
  properties: { from: { type: 'integer' }, to: { type: 'integer' } },
} as const;

/**
 * A text file's sections with ids and line ranges, at the file's current version.
 *
 * @param app - The agent scope the route joins.
 */
export async function agentOutlineRoutes(app: FastifyInstance): Promise<void> {
  app.get<{ Params: { projectId: string; fileId: string } }>(
    '/projects/:projectId/files/:fileId/outline',
    {
      schema: {
        summary: 'List a text file’s sections with ids and line ranges',
        description:
          'The file’s own headings, with the ids and levels the finished document gives them: files it includes, and what the project sets, count. ' +
          '`ETag` names this answer, not the version of the file: edit against `version`.',
        params: { type: 'object', required: ['projectId', 'fileId'], properties: { projectId: UUID, fileId: UUID } },
        response: {
          200: {
            type: 'object',
            required: ['id', 'path', 'version', 'sections', 'unread', 'mayMissTitles'],
            properties: {
              id: UUID,
              path: { type: 'string' },
              version: { type: 'integer' },
              sections: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'level', 'title', 'lines'],
                  properties: {
                    id: { type: ['string', 'null'] },
                    level: { type: 'integer', minimum: 0, description: '0 for the title of the document, 1 for that of a chapter; a level offset can make it more than 5.' },
                    title: UNTRUSTED_TEXT_SCHEMA,
                    lines: LINES_SCHEMA,
                  },
                },
              },
              unread: {
                type: 'array',
                description:
                  'Included files that hold no text, or whose text could not be read just now. Below their includes, ' +
                  'ids and levels can be others than in the finished document. Empty when nothing is missing.',
                items: { type: 'string' },
              },
              mayMissTitles: {
                type: 'boolean',
                description: 'True when the file has too many conditions to follow them all, so that some of its titles may not be listed.',
              },
            },
          },
          304: {
            description:
              'Nothing in the outline has changed since the answer whose `ETag` was sent: neither the file nor ' +
              'anything else its ids and levels come from.',
            type: 'null',
          },
          ...PROBLEM_RESPONSES,
          503: problemResponse('The live document cannot be read right now; retry shortly.'),
        },
      },
    },
    async (request, reply) => {
      const result = await request.server.agent.outline.execute(
        agentReadRequest(request),
        ProjectId.create(request.params.projectId),
        FileNodeId.create(request.params.fileId),
      );
      if (!result.success) return sendAgentError(reply, result.error);
      const outline = result.value;
      const etag = `"${outline.token}"`;
      markUntrusted(reply).header('etag', etag).header('cache-control', 'no-store');
      if (notModified(request, etag)) return reply.status(304).send();
      return reply.send({
        id: outline.id.value,
        path: outline.path,
        version: outline.version,
        sections: outline.sections.map((section) => ({
          id: section.id,
          level: section.level,
          title: section.title,
          lines: section.lines,
        })),
        unread: outline.unread,
        mayMissTitles: outline.mayMissTitles,
      });
    },
  );
}
