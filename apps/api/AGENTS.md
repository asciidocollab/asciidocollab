# API notes

Loaded when an agent reads files under `apps/api/`. The git routes follow `apps/git-worker/AGENTS.md`.

**Writing project files:** every route that creates, changes, moves or removes them does so inside `writeProjectFiles`
(`src/lib/git-write-lock.ts`), after the membership check. A bare look at the lock lets git begin before the write.

**Ids in a route path are checked once, for every route.** `requireUuidPathParameters`
(`src/plugins/uuid-path-parameters.ts`) runs first in `registerPlugins` and gives every route whose path names `:id` or
`:<something>Id` a last `preHandler` that answers 400 unless each is a UUID v4, so a handler may call `XxxId.create`
on a path id without a try. A path parameter ending in `Id` that is not a stored id goes in its `NOT_STORED_IDS`.

**Outlines for assistants.** `AgentOutlines` answers whoever needs the sections of a file: the outline itself, an edit, a
claim or a suggestion that names one. It asks `KeptOutlines`, which `di/agent.ts` makes once for the process, since it
goes on from what it read before. Whether a text is still the same is asked anew each time, and a file outside the
grant is never asked for: it counts as one nothing is known of. A section means the lines the outline showed; the API
turns it into lines, and collab knows no sections.

**Signing in — one way in.** A password is the only way to sign in; SAML 2.0 and Entra ID are planned, and
no sign-in reads `User.samlSubject` yet. Every route that signs a user in creates the session with
`startSession` (`apps/api/src/lib/start-session.ts`) and passes what the sign-in was decided on.
It stores the session and *then* reads the user again, because a password reset, a loss of administrator
rights or a removal changes the user first and ends the sessions after. Setting `request.session.userId`
anywhere else reopens that race. For the same reason a use case that changes a stored user calls
`UserRepository.saveChanges(loaded, updated)`, never `save`, which is for new users. It makes `updated` with
`user.with({ … })`, never `new User(…)`, which silently resets every optional field it does not name.

Every sign-in gets a new session id and ends the session the browser came with. A request still running on the
old one may finish, but neither its write (`PrismaSessionStore.set`) nor the cookie in its answer
(`settleSessionCookie` in `plugins/auth.ts`) counts. Never keep a right in the session that can be taken away:
`requireAdmin` and `/auth/session-status` read the stored user.

**Answers say nothing about other accounts.** Registration, password reset, email change and a request for another
verification link answer in the same words and after the same time whether or not an address has an account. Signing in
to an unverified account fails like a wrong password: otherwise registering an address and signing in would tell. Mail
that only some of these requests send goes through `BackgroundEmailSender` (`di/services.ts`), which does not wait for
the delivery; closing the server does. Refusals that do not depend on the address, such as a weak password, come before
the address is looked up.

**Verified, or no need to be.** `auth.emailVerification.required` can be turned off, and on again. Ask
`countsAsVerified` or `hasVerifiedEmail` (`plugins/require-email-verified.ts`), never `User.emailVerified` alone. Agents
act without a session: `AgentOwnerVerification` in the domain asks the same for the person behind a grant, and refuses
without ending the grant. A route that reads the session outside `verifiedRoutes` (`di/routes.ts`), such as the ones the
collaboration server asks, checks it itself. Store `true` in the user or the session only when the person proved the
address by following a link sent to it.

**A confirmation link needs the password too.** `POST /auth/verify-email` and `POST /auth/email/confirm` take the token
and the password of the account: programs that check mail open links, and somebody else may have registered the address.
No GET changes anything. Register such a route with `registerLinkConfirmation` (`lib/link-confirmation.ts`), which also
limits the attempts per link. It limits no password length, since registering does not either. Every route that signs a
person in calls `signIn` (`lib/sign-in.ts`).

**A new password ends what the old one opened.** Resetting or changing it ends the sessions, the agent grants, the
pending email changes and the reset links of the user; a new address ends the reset links. A password change ends
them before it is stored and again after it. `EmailChangeTokenRepository.confirm` and
`PasswordResetTokenRepository.savePassword` check the token, store the user and end the reset links in one transaction,
so a token deleted meanwhile changes nothing. Once the user is stored, a failure of what follows is only logged, unless
the same request can be repeated, as a reset can with its link.

**A session is not enough to move an account to another address.** Asking for one takes the current password, checked
before the new address is looked up. The old address is told when a change is asked for and when it is confirmed. The
first notice goes out before the lookup and does not name the new address: whoever asks can read it, and must not learn
from it who has an account.

**Whoever guesses the password in a session loses that session, and no other.** Every route where a signed-in person
enters their password runs its use case in `withPasswordAttempt` (`lib/password-attempts.ts`). All these routes share one
count per session, limited by `auth.login`. Only an `InvalidPasswordError` stays counted, and the last one ends the
session in the same request. Request limits of a route are separate and never end a session. Do not refuse the whole
account: somebody with a stolen session could then keep its owner from changing the password. The use case checks with `checkAccountPassword`, which counts a wrong password as a failed sign-in.

**Mail that anybody can have sent is limited per address.** A public route that mails an address somebody typed uses
`limitMailPerAddress` (`lib/mail-per-address.ts`) and answers the same, in the same time, when it sends nothing.
Registering needs no such limit: it mails an address only when it creates its account.

**No log names the recipient of a mail.** Senders log and throw `MailDeliveryError` (infrastructure), which keeps the
codes of a failure and drops what the mail server wrote. An error logged as `err` loses every mail address it quotes
(`API_LOG_SERIALIZERS`).

**Project cloning — membership is the commit point.** `POST /api/projects/:projectId/clone`
(`apps/api/src/routes/projects/clone.ts`, rate-limited by `project.clone.*`) copies a project any
member can reach into a new one the caller owns, via `CloneProjectUseCase`.

There is no transaction. The codebase has no unit-of-work abstraction, and a clone writes to
PostgreSQL *and* the filesystem, which no database transaction can span. Atomicity instead comes from
an ordering invariant, and **breaking that order is how you break the feature silently**:

> Every read path in the system authorizes on *membership*, not on the project row
> (`ProjectRepository.findByMemberId` → `members: { some: { userId } }`; every project-scoped use case
> gates on `projectMemberRepo.findByCompositeKey`). **A project row with no `ProjectMember` rows is
> therefore invisible and unreachable to every user, including the one who created it.**

So the clone builds everything — project row, file nodes, documents, assets, bytes, settings,
dictionary — while the project has **no members**, and writes the single owner `ProjectMember` row
**last**. That row is the commit point: it is the last write that can *fail the clone*, and nothing
written before it is visible. Any failure up to and including it runs compensating cleanup (delete the
project row, which cascades; then `ProjectFileStore.removeProject`). The membership write is itself
inside that cleanup region — a copy that fails to commit is the worst residue there is, being complete
but permanently unreachable. **The project row's own write is inside it too**, because an insert that
commits and then loses its acknowledgement leaves exactly that residue; a throw anywhere in the region
becomes a `CloneFailedError` rather than escaping, since only a returned refusal runs the cleanup.
`apps/api/tests/routes/projects/clone-invisibility.test.ts` tests the invariant in isolation, by
seeding a memberless project directly and proving nothing can see it.

The **audit entries are the one thing written after the commit point**, and deliberately: both are
best-effort and neither can strand anything, whereas recording them before it meant an abandoned copy
left a `project.cloned` entry that outlived the deleted project row (the FK is `ON DELETE SET NULL`)
and claimed a copy no user ever received.

Two deliberate differences from `DeleteProjectUseCase`, both of which look like omissions and are not:
cleanup does **not** call `YjsStateStore.deleteAllForProject`, because a clone persists no Yjs state —
each copied document gets a fresh `yjsStateId` and the collab server seeds the room from the file bytes,
exactly as it does for a newly created file; and the use case holds no `YjsStateStore` at all, which is
what makes that unreachable rather than merely unused.

**`ActiveCloneRegistry`** bounds each user to one clone in flight (`tryAcquire`/`release`, released in a
`finally`). The single `InMemoryActiveCloneRegistry` instance is built at the composition root
(`apps/api/src/di/services.ts`) and shared by every request; the route builds a fresh use case per
request but injects that shared instance. It is per API process — correct for the single-container
deployment, a known limit behind a load balancer.

