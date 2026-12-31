import { randomUUID } from 'node:crypto';
import { FilePath, ProjectId, RemoveUnfinishedProjectsUseCase } from '../../../src';
import { InMemoryUnfinishedProjects } from '../../ports/project/in-memory-unfinished-projects';
import { InMemoryProjectFileStore } from '../../ports/storage/in-memory-project-file-store';
import { InMemoryClock } from '../../ports/time/in-memory-clock';

const DAY_MS = 86_400_000;
const FILE = FilePath.create('/book.adoc');

/** Unfinished projects with a token and a file each, last touched the given days ago, and their removal after 7 days. */
async function setUp(ages: readonly number[], batchSize = 100) {
  const clock = new InMemoryClock();
  const projects = new InMemoryUnfinishedProjects();
  const fileStore = new InMemoryProjectFileStore();
  const ids = ages.map(() => ProjectId.create(randomUUID()));
  for (const [index, id] of ids.entries()) {
    projects.projects.set(id.value, { id, touchedAt: new Date(clock.now().getTime() - ages[index] * DAY_MS), credential: true });
    await fileStore.write(id, FILE, Buffer.from('text'));
  }
  const logger = { warn: jest.fn() };
  const useCase = new RemoveUnfinishedProjectsUseCase({ projects, fileStore, days: 7, batchSize, clock, logger });
  return { ids, projects, fileStore, logger, useCase };
}

describe('RemoveUnfinishedProjectsUseCase', () => {
  it('deletes every access token at once, and a project with its files after some days', async () => {
    const { ids: [old, recent], projects, fileStore, useCase } = await setUp([7, 6]);

    expect(await useCase.execute()).toEqual({ credentials: 2, projects: 1 });

    expect([...projects.projects.values()]).toEqual([expect.objectContaining({ id: recent, credential: false })]);
    expect(await fileStore.read(old, FILE)).toBeNull();
    expect(await fileStore.read(recent, FILE)).not.toBeNull();
  });

  it('deletes the access token of an import that was never queued once it is an hour old', async () => {
    const { ids, projects, useCase } = await setUp([1 / 24, 0.9 / 24]);
    for (const id of ids) projects.projects.set(id.value, { ...projects.projects.get(id.value)!, unqueued: true });

    expect(await useCase.execute()).toEqual({ credentials: 1, projects: 0 });

    expect([...projects.projects.values()].map(({ credential }) => credential)).toEqual([false, true]);
  });

  it('deletes every project that is due, never looking for more than a batch at a time', async () => {
    const { projects, useCase } = await setUp([8, 8, 8, 8, 8], 2);
    const batches = jest.spyOn(projects, 'findAbandoned');

    expect(await useCase.execute()).toMatchObject({ projects: 5 });

    expect(batches.mock.calls.map(([, limit]) => limit)).toEqual([2, 2, 2]);
    expect(projects.projects.size).toBe(0);
  });

  it('finds nothing to do without unfinished projects', async () => {
    const { useCase, logger } = await setUp([]);
    expect(await useCase.execute()).toEqual({ credentials: 0, projects: 0 });
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it.each([1, 2, 100])('leaves a project that cannot be deleted and removes all others, %d at a time', async (batchSize) => {
    const { ids, projects, fileStore, logger, useCase } = await setUp([8, 8, 8, 8], batchSize);
    const error = new Error('unreachable');
    const stuck = [ids[0], ids[2]];
    const remove = projects.deleteAbandoned.bind(projects);
    jest.spyOn(projects, 'deleteAbandoned').mockImplementation(async (id, before) => {
      if (stuck.includes(id)) throw error;
      return remove(id, before);
    });

    expect(await useCase.execute()).toMatchObject({ projects: 2 });

    expect([...projects.projects.values()].map(({ id }) => id)).toEqual(stuck);
    expect(await Promise.all(ids.map(async (id) => (await fileStore.read(id, FILE)) !== null))).toEqual([true, false, true, false]);
    expect(logger.warn.mock.calls).toEqual(stuck.map(({ value: projectId }) => ['deleting an unfinished project failed', { projectId, error }]));
  });

  it('removes the files of a project before it deletes the next one', async () => {
    const { ids: [first, second], projects, fileStore, useCase } = await setUp([8, 8]);
    const steps: string[] = [];
    jest.spyOn(projects, 'deleteAbandoned').mockImplementation(async ({ value }) => steps.push(`project ${value}`) > 0);
    jest.spyOn(fileStore, 'removeProject').mockImplementation(async ({ value }) => void steps.push(`files ${value}`));

    await useCase.execute();

    expect(steps).toEqual([`project ${first.value}`, `files ${first.value}`, `project ${second.value}`, `files ${second.value}`]);
  });

  it('keeps the files of a project that somebody got in the meantime', async () => {
    const { ids: [taken], projects, fileStore, logger, useCase } = await setUp([8], 1);
    jest.spyOn(projects, 'deleteAbandoned').mockResolvedValue(false);

    expect(await useCase.execute()).toMatchObject({ projects: 0 });

    expect(await fileStore.read(taken, FILE)).not.toBeNull();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('logs a step that fails and runs the others', async () => {
    const { ids: [first], projects, fileStore, logger, useCase } = await setUp([8, 8]);
    const error = new Error('unreachable');
    jest.spyOn(projects, 'dropCredentials').mockRejectedValue(error);
    jest.spyOn(projects, 'dropUnqueuedCredentials').mockRejectedValue(error);
    jest.spyOn(fileStore, 'removeProject').mockRejectedValueOnce(error);

    expect(await useCase.execute()).toEqual({ credentials: 0, projects: 2 });

    expect(logger.warn.mock.calls).toEqual([
      ['deleting the access tokens of failed imports failed', { error }],
      ['deleting the access tokens of imports that never started failed', { error }],
      ['deleting the files of an unfinished project failed', { projectId: first.value, error }],
    ]);
  });

  it('stops when the projects cannot be read', async () => {
    const { projects, logger, useCase } = await setUp([8]);
    jest.spyOn(projects, 'findAbandoned').mockRejectedValue(new Error('unreachable'));

    expect(await useCase.execute()).toEqual({ credentials: 1, projects: 0 });

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});
