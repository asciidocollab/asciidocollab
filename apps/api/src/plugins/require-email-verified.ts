import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { UserId, type User } from '@asciidocollab/domain';
import '../types/session';

/**
 * Tells whether an account may be used as far as its email address goes: the address is verified, or this
 * instance does not require that.
 *
 * @param app - Carries the configuration.
 * @param user - What is known about the address.
 * @returns True when nothing about the address is in the way.
 */
export function countsAsVerified(app: Pick<FastifyInstance, 'config'>, user: Pick<User, 'emailVerified'>): boolean {
  return user.emailVerified || !app.config.auth.emailVerification.required;
}

/**
 * Tells whether the signed-in user has confirmed their email address, or does not need to.
 *
 * A verified address stays verified, so a session that says so is believed. One that does not may be older
 * than the verification, which can happen in another browser: then the stored user decides, and the session
 * remembers it. It never remembers that no verification was required, because that can change.
 *
 * @param request - The request of a signed-in user.
 * @returns True when the address is confirmed or need not be; false otherwise, or when nobody is signed in.
 */
export async function hasVerifiedEmail(request: FastifyRequest): Promise<boolean> {
  const { userId, emailVerified } = request.session;
  if (!userId) return false;
  if (countsAsVerified(request.server, { emailVerified: emailVerified === true })) return true;
  const user = await request.server.repos.user.findById(UserId.create(userId));
  if (!user?.emailVerified) return false;
  request.session.emailVerified = true;
  return true;
}

/**
 * Fastify preHandler that rejects requests from users whose email is not yet verified.
 *
 * @param request - The request whose signed-in user is checked.
 * @param reply - Fastify reply used to send the 403.
 * @returns Nothing when the request may go on, otherwise the reply that was sent.
 */
export async function requireEmailVerified(request: FastifyRequest, reply: FastifyReply): Promise<void> {
  if (!request.session.userId || (await hasVerifiedEmail(request))) return;
  return reply.status(403).send({
    error: { code: 'EMAIL_NOT_VERIFIED', message: 'Email address must be verified to access this resource' },
  });
}
