import { createHash } from 'node:crypto';
import type { Extension, onConnectPayload } from '@hocuspocus/server';
import { RepeatedDenials } from '@asciidocollab/infrastructure';
import { COLLAB_OTHER_USER, COLLAB_REFUSED_DURING_GIT_OPERATION, COLLAB_SIGNED_OUT, COLLAB_USER_PARAMETER } from '@asciidocollab/shared';
import type { Logger } from 'pino';
import { logCollabConnectionDenial } from '../audit-log-denial.js';
import { ApiRights, type ApiRightsOptions, type RightsAnswer } from '../api-rights.js';

/** Options for AuthHookExtension. */
export interface AuthHookOptions extends ApiRightsOptions {
  /** Pino logger instance. */
  logger: Logger;
  /**
   * Allowlist of accepted WebSocket-handshake Origins (CSWSH defence). An empty
   * list disables the check (development); in production it should list the web app origin(s).
   */
  allowedOrigins?: string[];
}

const POLICY_VIOLATION = { code: 1008, reason: 'Policy Violation' };

/** Who asks for which document, for telling repeats apart. The API names nobody it refuses, so the sign-in cookie stands for the user, as a hash. */
function subjectOf({ documentName, requestHeaders }: onConnectPayload): string {
  const cookie = createHash('sha256').update(requestHeaders.get('cookie') ?? '').digest('base64');
  return `${cookie}|${documentName}`;
}

/** What the browser is told of a refusal: a reason that it can act on, or only that there is one. */
function refusalFor(answer: Exclude<RightsAnswer, { kind: 'granted' }>): typeof POLICY_VIOLATION {
  if (answer.kind === 'git-operation') return { ...POLICY_VIOLATION, reason: COLLAB_REFUSED_DURING_GIT_OPERATION };
  if (answer.kind === 'refused' && answer.isSignedOut) return { ...POLICY_VIOLATION, reason: COLLAB_SIGNED_OUT };
  return POLICY_VIOLATION;
}

/** Hocuspocus extension that validates each incoming WebSocket connection against the API auth endpoint. */
export class AuthHookExtension implements Extension {
  private readonly rights: ApiRights;
  private readonly logger: Logger;
  private readonly allowedOrigins: string[];
  private readonly denials = new RepeatedDenials();

  /** Creates an AuthHookExtension with the given options. */
  constructor(options: AuthHookOptions) {
    this.rights = new ApiRights(options);
    this.logger = options.logger;
    this.allowedOrigins = options.allowedOrigins ?? [];
  }

  /** Rejects the connection, logging the denial with resource + reason (never the cookie). */
  private deny(
    payload: onConnectPayload,
    reason: string,
    { refusal = POLICY_VIOLATION, errorClass }: { refusal?: typeof POLICY_VIOLATION; errorClass?: string } = {},
  ): never {
    const repeated = this.denials.isRepeat(subjectOf(payload), reason);
    logCollabConnectionDenial(this.logger, { resource: payload.documentName, reason, errorClass }, repeated);
    throw refusal;
  }

  /**
   * Called by Hocuspocus for each new WebSocket connection. A connection the API accepts gets the person, the role
   * and the end of the sign-in in its context. An observer's takes no changes, and neither does a presence room: who has which file open is
   * published as awareness, which that does not stop.
   *
   * @param payload - The connection, its room and its request.
   * @returns Once the connection is accepted.
   * @throws {object} The code and the reason of a refusal.
   */
  async onConnect(payload: onConnectPayload): Promise<void> {
    const { documentName, requestHeaders, requestParameters } = payload;

    // Reject cross-site WebSocket hijacking attempts by enforcing an Origin allowlist
    // before doing any work. Skipped when no allowlist is configured (development).
    if (this.allowedOrigins.length > 0) {
      // Hocuspocus v4 delivers requestHeaders as a web Headers object (case-insensitive .get()).
      const origin = requestHeaders.get('origin');
      if (!origin || !this.allowedOrigins.includes(origin)) {
        this.deny(payload, 'origin_not_allowed');
      }
    }

    const askedAt = Date.now();
    const answer = await this.rights.ask(documentName, requestHeaders.get('cookie'));
    if (answer.kind !== 'granted') {
      const errorClass = answer.kind === 'unknown' ? answer.errorClass : undefined;
      this.deny(payload, answer.reason, { refusal: refusalFor(answer), errorClass });
    }

    // What a page holds was written by the person who opened it, whoever signed in to the browser since.
    const openedBy = requestParameters.get(COLLAB_USER_PARAMETER);
    if (openedBy !== null && openedBy !== answer.userId) {
      this.deny(payload, COLLAB_OTHER_USER, { refusal: { ...POLICY_VIOLATION, reason: COLLAB_OTHER_USER } });
    }

    payload.context.userId = answer.userId;
    if (answer.sessionMsLeft !== null) payload.context.sessionEndsAt = askedAt + answer.sessionMsLeft;
    if (answer.role !== null) payload.context.role = answer.role;
    // The boundary itself: what the page lets an observer type is not relied upon.
    payload.connectionConfig.readOnly = answer.role !== 'editor';
    this.denials.granted(subjectOf(payload));
  }
}
