import type { FastifyRequest } from 'fastify';
import { ensureDemoProjectMembership } from '../bootstrap/demo-project';
import { startSession, type SignInEvidence } from './start-session';

/**
 * Signs the browser of this request in and makes sure the person can read the bundled demo project. Everybody
 * signs in here however they got their account, so this also covers accounts created since the last start of the
 * server. Demo access never fails a sign-in.
 *
 * @param request - The request that signs in.
 * @param evidence - What the sign-in was decided on.
 * @returns True when the user is signed in, false when the user changed in the meantime and is not.
 * @throws {Error} When the session cannot be stored although the user is still the same.
 */
export async function signIn(request: FastifyRequest, evidence: SignInEvidence): Promise<boolean> {
  if (!(await startSession(request, evidence))) return false;
  const { project, projectMember } = request.server.repos;
  await ensureDemoProjectMembership({ repos: { project, projectMember }, logger: request.log }, evidence.userId);
  return true;
}
