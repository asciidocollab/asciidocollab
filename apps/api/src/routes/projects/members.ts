import type { FastifyInstance } from "fastify";
import {
  AddMemberUseCase,
  ChangeMemberRoleUseCase,
  RemoveMemberUseCase,
  UserId,
  ProjectId,
  Role,
  DomainError,
  PermissionDeniedError,
  ProjectNotFoundError,
  UserNotFoundError,
  ProjectMemberAlreadyExistsError,
  MemberNotFoundError,
  CannotRemoveLastOwnerError,
} from "@asciidocollab/domain";
import type { AddMemberDto } from "@asciidocollab/shared";
import { getAuthenticatedUserId } from "../../plugins/require-auth";
import { limitPerPerson } from "../../lib/limit-per-person";
import { requireProjectMembership } from "../../lib/git-write-lock";
import { requestContextFrom } from "../../lib/request-context";
import { requestLogger } from "../../lib/request-logger";
import { UUID_V4 } from "../../lib/uuid-v4";

function mapMemberError(error: DomainError): { status: number; code: string } {
  if (error instanceof PermissionDeniedError) return { status: 403, code: "FORBIDDEN" };
  if (error instanceof ProjectNotFoundError) return { status: 404, code: "NOT_FOUND" };
  if (error instanceof UserNotFoundError) return { status: 404, code: "USER_NOT_FOUND" };
  if (error instanceof MemberNotFoundError) return { status: 404, code: "MEMBER_NOT_FOUND" };
  if (error instanceof ProjectMemberAlreadyExistsError) return { status: 409, code: "ALREADY_A_MEMBER" };
  if (error instanceof CannotRemoveLastOwnerError) return { status: 409, code: "CANNOT_REMOVE_LAST_OWNER" };
  return { status: 400, code: "VALIDATION_ERROR" };
}

/**
 * Registers the project member management routes.
 *
 * @param app - The Fastify instance to register the routes on.
 */
export async function memberRoutes(app: FastifyInstance): Promise<void> {
  /**
   * GET /api/projects/:id/members - List all members of a project.
   */
  app.get<{ Params: { id: string } }>("/api/projects/:id/members", {
    schema: {
      params: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" } },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const sessionUserId = getAuthenticatedUserId(request);

    try {
      const membership = await requireProjectMembership(request, UserId.create(sessionUserId), ProjectId.create(id));
      if (!membership.success) {
        return reply.status(403).send({ error: { code: "FORBIDDEN", message: "Not a member of this project" } });
      }

      const members = await request.server.repos.projectMember.findByProjectId(ProjectId.create(id));

      const users = await Promise.all(
        members.map((member) => request.server.repos.user.findById(member.userId)),
      );

      if (users.includes(null)) {
        return reply.status(500).send({
          error: { code: "INTERNAL_ERROR", message: "Failed to fetch member data" },
        });
      }

      return reply.status(200).send({
        data: {
          members: members.map((member, index) => ({
            userId: member.userId.value,
            email: users[index]!.email.value,
            displayName: users[index]!.displayName,
            // The avatar the member configured, so a commit author, a blame line or a presence
            // marker draws the same avatar for them everywhere.
            avatarKey: users[index]!.avatarKey ?? null,
            role: member.role.value,
            joinedAt: member.joinedAt.toISOString(),
          })),
        },
      });
    } catch {
      return reply.status(500).send({
        error: { code: "INTERNAL_ERROR", message: "Failed to fetch members" },
      });
    }
  });

  /**
   * POST /api/projects/:id/members - Add somebody the user search found to a project.
   */
  app.post<{ Params: { id: string }; Body: AddMemberDto }>("/api/projects/:id/members", {
    config: { rateLimit: limitPerPerson(app.config.project.memberAdd) },
    schema: {
      params: {
        type: "object",
        required: ["id"],
        properties: { id: { type: "string" } },
      },
      body: {
        type: "object",
        required: ["userId", "role"],
        properties: {
          userId: { type: "string", pattern: UUID_V4.source },
          role: { type: "string", enum: ["viewer", "editor", "owner"] },
        },
      },
    },
  }, async (request, reply) => {
    const { id } = request.params;
    const { userId, role } = request.body;

    const sessionUserId = getAuthenticatedUserId(request);

    const useCase = new AddMemberUseCase(
      request.server.repos.user,
      request.server.repos.projectMember,
      request.server.repos.auditLog,
      app.config.auth.emailVerification,
      requestLogger(request),
    );

    const result = await useCase.execute({
      actorId: UserId.create(sessionUserId),
      projectId: ProjectId.create(id),
      userId: UserId.create(userId),
      role: Role.create(role),
      context: requestContextFrom(request),
    });

    if (!result.success) {
      const { status, code } = mapMemberError(result.error);
      const message = result.error instanceof UserNotFoundError ? "There is no account to add for this person" : result.error.message;
      return reply.status(status).send({ error: { code, message } });
    }

    const { member, user: addedUser } = result.value;

    return reply.status(201).send({
      data: {
        userId: addedUser.id.value,
        email: addedUser.email.value,
        displayName: addedUser.displayName,
        avatarKey: addedUser.avatarKey ?? null,
        role: role,
        joinedAt: member.joinedAt.toISOString(),
      },
    });
  });

  /**
   * PATCH /api/projects/:id/members/:userId - Update a member's role.
   */
  app.patch<{ Params: { id: string; userId: string }; Body: { role: "viewer" | "editor" | "owner" } }>("/api/projects/:id/members/:userId", {
    schema: {
      params: {
        type: "object",
        required: ["id", "userId"],
        properties: {
          id: { type: "string" },
          userId: { type: "string" },
        },
      },
      body: {
        type: "object",
        required: ["role"],
        properties: {
          role: { type: "string", enum: ["viewer", "editor", "owner"] },
        },
      },
    },
  }, async (request, reply) => {
    const { id, userId } = request.params;
    const { role } = request.body;

    const sessionUserId = getAuthenticatedUserId(request);

    const useCase = new ChangeMemberRoleUseCase(
      request.server.repos.project,
      request.server.repos.projectMember,
      request.server.repos.auditLog,
      request.server.projectEvents,
      request.server.stores.collaborativeContentEditor,
      requestLogger(request),
    );

    const result = await useCase.execute(
      UserId.create(sessionUserId),
      ProjectId.create(id),
      UserId.create(userId),
      Role.create(role),
      requestContextFrom(request),
    );

    if (!result.success) {
      const { status, code } = mapMemberError(result.error);
      return reply.status(status).send({ error: { code, message: result.error.message } });
    }

    return reply.status(200).send({ data: { userId, role } });
  });

  /**
   * DELETE /api/projects/:id/members/:userId - Remove a member from a project.
   */
  app.delete<{ Params: { id: string; userId: string } }>("/api/projects/:id/members/:userId", {
    schema: {
      params: {
        type: "object",
        required: ["id", "userId"],
        properties: {
          id: { type: "string" },
          userId: { type: "string" },
        },
      },
    },
  }, async (request, reply) => {
    const { id, userId } = request.params;
    const sessionUserId = getAuthenticatedUserId(request);

    const useCase = new RemoveMemberUseCase(
      request.server.repos.project,
      request.server.repos.projectMember,
      request.server.repos.auditLog,
      request.server.agent.endAgentGrant,
      request.server.projectEvents,
      request.server.stores.collaborativeContentEditor,
      requestLogger(request),
    );

    const result = await useCase.execute(
      UserId.create(sessionUserId),
      ProjectId.create(id),
      UserId.create(userId),
      requestContextFrom(request),
    );

    if (!result.success) {
      const { status, code } = mapMemberError(result.error);
      return reply.status(status).send({ error: { code, message: result.error.message } });
    }

    return reply.status(200).send({ data: { message: "Member removed successfully" } });
  });
}
