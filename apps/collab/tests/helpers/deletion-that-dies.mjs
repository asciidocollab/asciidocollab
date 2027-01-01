/**
 * Deletes a node, or the project when there is no node id, as the API does, in a process of its own that kills itself at a given step. Run by
 * `shared-project.ts` with the built packages.
 */
import { readdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { PrismaClient } from '@asciidocollab/db';
import { PrismaPg } from '@prisma/adapter-pg';
import {
  FilesystemProjectFileStore,
  FilesystemYjsStateStore,
  PrismaAuditLogRepository,
  PrismaDocumentRepository,
  PrismaFileNodeRepository,
  PrismaProjectMemberRepository,
  PrismaProjectRepository,
} from '@asciidocollab/infrastructure';
import { DeleteFileUseCase, DeleteProjectUseCase, FileNodeId, ProjectId, UserId } from '@asciidocollab/domain';

const [databaseUrl, storageRoot, projectId, actorId, nodeId, step] = process.argv.slice(2);

/** Ends the process as a crash does when this is the step it is to die at. */
async function dieAt(here) {
  if (step !== here) return;
  process.kill(process.pid, 'SIGKILL');
  await new Promise(() => {});
}

const database = new PrismaClient({ adapter: new PrismaPg(databaseUrl) });
const files = new FilesystemProjectFileStore(storageRoot);
/** Dies at each step of setting something aside and removing it from `directory`. */
function dying(setAside, directory) {
  return async (...place) => {
    await dieAt('before the files are set aside');
    const aside = await setAside(...place);
    await dieAt('before the deletion is saved');
    return {
      ...aside,
      discard: async () => {
        await dieAt('before the files are removed');
        if (step === 'while the files are removed') {
          const [first] = (await readdir(directory, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
          await rm(path.join(first.parentPath, first.name));
          await dieAt(step);
        }
        await aside.discard();
      },
    };
  };
}

files.setAside = dying(files.setAside.bind(files), path.join(storageRoot, projectId, '.collab', 'deleted'));
files.setProjectAside = dying(files.setProjectAside.bind(files), path.join(storageRoot, '.deleted-projects'));
const members = new PrismaProjectMemberRepository(database);
const auditLog = new PrismaAuditLogRepository(database);
const states = new FilesystemYjsStateStore(storageRoot);
const actor = UserId.create(actorId);
const project = ProjectId.create(projectId);
if (nodeId === '') {
  // No assistant has a grant here.
  const grants = { removeProject: async () => [] };
  await new DeleteProjectUseCase(new PrismaProjectRepository(database), members, auditLog, grants, files, states).execute(actor, project);
} else {
  const nodes = new PrismaFileNodeRepository(database);
  const documents = new PrismaDocumentRepository(database);
  await new DeleteFileUseCase(members, nodes, documents, auditLog, files, states).execute(actor, FileNodeId.create(nodeId), project);
}
process.stderr.write(`The deletion ended before it could die: ${step}\n`);
process.exit(1);
