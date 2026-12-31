import { randomUUID } from 'node:crypto';
import type { GitOperationKind, GitOperationState, PrismaClient } from '@prisma/client';
import { ProjectId } from '@asciidocollab/domain';
import { PrismaUnfinishedProjects } from '../../../src/persistence/project/prisma-unfinished-projects';
import { waitForBlockedStatements } from '../../helpers/blocked-statements';
import { startTestContainer, stopTestContainer, TestContainer } from '../../helpers/prisma-test-container';

const CUTOFF = new Date('2026-06-10T12:00:00.000Z');
const LATER = new Date(CUTOFF.getTime() + 1);
const USER = randomUUID();

/** What there is besides the bare project. */
interface Extras {
  readonly at?: Date;
  readonly updatedAt?: Date;
  readonly member?: boolean;
  readonly operations?: readonly { kind?: GitOperationKind; state: GitOperationState; createdAt?: Date; finishedAt?: Date | null }[];
  readonly fileAt?: Date;
  readonly lockedUntil?: Date;
  /** When the repository was last synced; null for the link of an import that never got through. */
  readonly syncedAt?: Date | null;
}

const FAILED_IMPORT = [{ state: 'FAILED' }] as const;

describe('PrismaUnfinishedProjects', () => {
  let container: TestContainer;
  let prisma: PrismaClient;
  let unfinished: PrismaUnfinishedProjects;

  beforeAll(async () => {
    container = await startTestContainer();
    prisma = container.client;
    unfinished = new PrismaUnfinishedProjects(prisma);
    await prisma.user.create({ data: { id: USER, email: 'ada@example.com', displayName: 'Ada' } });
  });

  beforeEach(async () => {
    await prisma.project.deleteMany();
  });

  afterAll(async () => {
    await stopTestContainer(container);
  });

  /** Creates a project with a credential, by default an old one without members and with nothing in it. */
  async function project({ at = CUTOFF, updatedAt = at, member = false, operations = [], fileAt, lockedUntil, syncedAt = null }: Extras = {}): Promise<ProjectId> {
    const id = randomUUID();
    await prisma.project.create({
      data: {
        id,
        name: 'Book',
        createdAt: at,
        updatedAt,
        gitCredential: { create: { provider: 'GITHUB', encryptedToken: 'x', createdByUserId: USER } },
        gitRepository: { create: { provider: 'GITHUB', remoteUrl: 'https://github.com/a/b.git', credentialRef: id, lastSyncAt: syncedAt } },
        gitOperations: {
          create: operations.map(({ kind = 'IMPORT', state, createdAt = CUTOFF, finishedAt = CUTOFF }) => ({ kind, state, createdAt, finishedAt, triggeredByUserId: USER })),
        },
        ...(member ? { members: { create: { userId: USER, role: 'OWNER' } } } : {}),
        ...(fileAt ? { fileNodes: { create: { name: 'Book', type: 'FOLDER', path: '/', createdAt: fileAt, updatedAt: fileAt } } } : {}),
        ...(lockedUntil ? { gitProjectLock: { create: { holderId: randomUUID(), expiresAt: lockedUntil } } } : {}),
      },
    });
    return ProjectId.create(id);
  }

  const exists = async ({ value: id }: ProjectId) => (await prisma.project.count({ where: { id } })) === 1;
  const holdsCredential = async ({ value: projectId }: ProjectId) => (await prisma.gitCredential.count({ where: { projectId } })) === 1;

  describe('dropCredentials', () => {
    it.each<GitOperationState>(['FAILED', 'ABORTED'])('deletes the token of an import that ended as %s and keeps the project', async (state) => {
      const failed = await project({ operations: [{ state }] });
      expect(await unfinished.dropCredentials()).toBe(1);
      expect(await holdsCredential(failed)).toBe(false);
      expect(await exists(failed)).toBe(true);
    });

    it.each<[string, Extras]>([
      ['a project with a member', { member: true, operations: FAILED_IMPORT }],
      ['an import that waits', { operations: [{ state: 'QUEUED', finishedAt: null }] }],
      ['an import that runs', { operations: [{ state: 'RUNNING', finishedAt: null }] }],
      ['an import that succeeded', { operations: [{ state: 'FAILED' }, { state: 'SUCCEEDED' }] }],
      ['another operation that failed', { operations: [{ kind: 'PUSH', state: 'FAILED' }] }],
      ['a project without operations', {}],
    ])('keeps the token of %s', async (_what, extras) => {
      const kept = await project(extras);
      expect(await unfinished.dropCredentials()).toBe(0);
      expect(await unfinished.dropCredentials(kept)).toBe(0);
      expect(await holdsCredential(kept)).toBe(true);
    });

    it('looks only at the project it is asked about', async () => {
      const asked = await project({ operations: FAILED_IMPORT });
      const other = await project({ operations: FAILED_IMPORT });
      expect(await unfinished.dropCredentials(asked)).toBe(1);
      expect(await holdsCredential(asked)).toBe(false);
      expect(await holdsCredential(other)).toBe(true);
    });
  });

  describe('dropUnqueuedCredentials', () => {
    /** Creates a project whose token was stored at a moment. */
    async function withTokenOf(createdAt: Date, extras?: Extras) {
      const id = await project(extras);
      await prisma.gitCredential.update({ where: { projectId: id.value }, data: { createdAt } });
      return id;
    }

    it('deletes the token of a project whose import was never queued and keeps the project', async () => {
      const unqueued = await withTokenOf(CUTOFF);
      expect(await unfinished.dropUnqueuedCredentials(CUTOFF)).toBe(1);
      expect(await holdsCredential(unqueued)).toBe(false);
      expect(await exists(unqueued)).toBe(true);
    });

    it.each<[string, Extras, Date?]>([
      ['stored later', {}, LATER],
      ['of a project with a member', { member: true }],
      ['of a project with files', { fileAt: CUTOFF }],
      ['of an import that waits', { operations: [{ state: 'QUEUED', finishedAt: null }] }],
      ['of an import that runs', { operations: [{ state: 'RUNNING', finishedAt: null }] }],
      ['of an import that succeeded', { operations: [{ state: 'SUCCEEDED' }] }],
    ])('keeps the token %s', async (_what, extras, storedAt = CUTOFF) => {
      const kept = await withTokenOf(storedAt, extras);
      expect(await unfinished.dropUnqueuedCredentials(CUTOFF)).toBe(0);
      expect(await holdsCredential(kept)).toBe(true);
    });
  });

  describe('discard', () => {
    it('deletes a project nobody got, with its link and its token', async () => {
      const given = await project({ at: new Date() });
      expect(await unfinished.discard(given)).toBe(true);
      expect(await exists(given)).toBe(false);
      expect(await holdsCredential(given)).toBe(false);
      expect(await unfinished.discard(given)).toBe(false);
    });

    it('keeps a project with a member, and one with an operation that waits', async () => {
      const owned = await project({ member: true });
      const waiting = await project({ operations: [{ state: 'QUEUED', finishedAt: null }] });
      expect(await unfinished.discard(owned)).toBe(false);
      expect(await unfinished.discard(waiting)).toBe(false);
      expect(await exists(owned)).toBe(true);
      expect(await exists(waiting)).toBe(true);
    });

    it('keeps a project that gets its member while it is about to be deleted', async () => {
      const copied = await project();
      const added = Promise.withResolvers<void>();
      const mayCommit = Promise.withResolvers<void>();
      const adding = prisma.$transaction(async (transaction) => {
        await transaction.projectMember.create({ data: { projectId: copied.value, userId: USER, role: 'OWNER' } });
        added.resolve();
        await mayCommit.promise;
      });
      await added.promise;
      const discarding = unfinished.discard(copied);
      // It waits for the member's transaction.
      await waitForBlockedStatements(prisma, 1);
      mayCommit.resolve();
      await adding;
      expect(await discarding).toBe(false);
      expect(await exists(copied)).toBe(true);
    });
  });

  describe('findAbandoned and deleteAbandoned', () => {
    it.each<[string, Extras]>([
      ['that never got a root folder', {}],
      ['whose import failed', { operations: FAILED_IMPORT }],
      ['whose failed import left files', { operations: FAILED_IMPORT, fileAt: CUTOFF }],
      ['whose lock ran out', { lockedUntil: CUTOFF }],
    ])('deletes a project %s', async (_what, extras) => {
      const old = await project(extras);
      expect(await unfinished.findAbandoned(CUTOFF, 10, [])).toEqual([old]);
      expect(await unfinished.deleteAbandoned(old, CUTOFF)).toBe(true);
      expect(await exists(old)).toBe(false);
    });

    it.each<[string, Extras]>([
      ['with a member', { member: true, operations: FAILED_IMPORT }],
      ['created later', { at: LATER }],
      ['changed later', { updatedAt: LATER }],
      ['whose import runs', { operations: [{ state: 'RUNNING', finishedAt: null }] }],
      ['whose import failed later', { operations: [{ state: 'FAILED', finishedAt: LATER }] }],
      ['with a file written later', { operations: FAILED_IMPORT, fileAt: LATER }],
      ['that something still locks', { lockedUntil: LATER }],
      ['with files and no failed import, which had an owner once', { fileAt: CUTOFF }],
      ['whose import got through although it was reported as failed', { operations: FAILED_IMPORT, fileAt: CUTOFF, syncedAt: CUTOFF }],
    ])('keeps a project %s', async (_what, extras) => {
      const kept = await project(extras);
      expect(await unfinished.findAbandoned(CUTOFF, 10, [])).toEqual([]);
      expect(await unfinished.deleteAbandoned(kept, CUTOFF)).toBe(false);
      expect(await exists(kept)).toBe(true);
    });

    it('finds the oldest ones first, no more than asked for and none that is left out', async () => {
      const newer = await project();
      const older = await project({ at: new Date(0) });
      expect(await unfinished.findAbandoned(CUTOFF, 1, [])).toEqual([older]);
      expect(await unfinished.findAbandoned(CUTOFF, 1, [older])).toEqual([newer]);
      expect(await unfinished.findAbandoned(CUTOFF, 1, [older, newer])).toEqual([]);
    });

    it('keeps a project that is taken up again after it was found', async () => {
      const taken = await project();
      expect(await unfinished.findAbandoned(CUTOFF, 10, [])).toEqual([taken]);
      await prisma.projectMember.create({ data: { projectId: taken.value, userId: USER, role: 'OWNER' } });
      expect(await unfinished.deleteAbandoned(taken, CUTOFF)).toBe(false);
      expect(await exists(taken)).toBe(true);
    });
  });
});
