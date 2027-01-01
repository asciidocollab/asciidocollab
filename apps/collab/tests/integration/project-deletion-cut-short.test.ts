import { FilePath } from '@asciidocollab/domain';
import { sharedProject } from '../helpers/shared-project';

const TITLE = '= Guide\n';

describe('a project whose deletion is cut short because the API dies', () => {
  let project: Awaited<ReturnType<typeof sharedProject>>;

  beforeEach(async () => {
    project = await sharedProject();
  });

  afterEach(async () => {
    await project?.cleanup();
  });

  it('keeps every file while it is still there', async () => {
    const file = await project.addFile(project.rootId, '/guide.adoc', TITLE);
    await project.open(file);

    expect(await project.removeAndDie('project', 'before the files are set aside')).toBe('');
    expect(await project.settleProjects()).toEqual({ putBack: 0, removed: 0, unsettled: 0 });
    expect(await project.removeAndDie('project', 'before the deletion is saved')).toBe('');
    expect(await project.textOnDisk(file.id)).toBeNull();
    // What is typed into an empty document would win over the text that comes back.
    await expect(project.open(file)).rejects.toThrow('is not in the storage');
    expect(await project.settleProjects()).toEqual({ putBack: 1, removed: 0, unsettled: 0 });

    expect(await project.isThere()).toBe(true);
    expect(await project.textOnDisk(file.id)).toBe(TITLE);
    expect(await project.open(file)).toBe(TITLE);
    expect(await project.differences()).toEqual({ orphans: [], missing: [] });
  });

  it.each(['before the files are removed', 'while the files are removed'])('leaves nothing once it is gone, when that happens %s', async (step) => {
    await project.addFile(project.rootId, '/guide.adoc', TITLE);
    await project.addFile(project.rootId, '/other.adoc', TITLE);

    expect(await project.removeAndDie('project', step)).toBe('');
    expect(await project.isThere()).toBe(false);
    expect(await project.everyFile()).not.toEqual([]);
    expect(await project.settleProjects()).toEqual({ putBack: 0, removed: 1, unsettled: 0 });

    expect(await project.everyFile()).toEqual([]);
  });

  it('lets a file be deleted and made again whose text is lost', async () => {
    const file = await project.addFile(project.rootId, '/guide.adoc', TITLE);
    await project.files.remove(project.projectId, FilePath.create('/guide.adoc'));
    await expect(project.open(file)).rejects.toThrow('is not in the storage');

    await project.remove(file.id);
    await expect(project.open(file)).rejects.toThrow('is deleted');
    const again = await project.addFile(project.rootId, '/guide.adoc', TITLE);

    expect(await project.open(again)).toBe(TITLE);
  });
});
