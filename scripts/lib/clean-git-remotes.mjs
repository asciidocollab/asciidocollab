#!/usr/bin/env node
// Deletes the repositories of the local git remote (scripts/dev-git-remote.mjs) that nothing uses any
// more, mostly those that browser tests leave behind. scripts/dev.sh runs it before it starts the remote.
//
// A repository goes only when all of this is true:
// - no project in the dev database is linked to one of its name: a linked project would lose its remote
//   and every sync would fail;
// - it was never used with another database, whose projects cannot be asked. The remote notes the database
//   in each repository; one from before it did so is kept;
// - nothing asked the remote for it for 30 days, so that it outlives the project that was linked to it.
// When the database cannot be read, nothing is deleted.
//
// Usage: ASCIIDOCOLLAB_DATABASE_URL=… node scripts/lib/clean-git-remotes.mjs <folder of the repositories>
// Prints an id of the database for the remote to note, and on stderr how many repositories it deleted.

import { existsSync, lstatSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MAX_IDLE_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Names, in each repository, the databases it was used with, one per line. */
const DATABASES_FILE = 'asciidocollab-databases';

/** Stands for a database that nobody noted. */
const UNKNOWN = 'unknown';

/** Ends the name of a repository that is being deleted, so that half of one never passes for a whole one. */
const DELETING = '.deleting';

/** Seeded by the remote itself, for trying the import. */
const SEEDED = 'handbook';

/**
 * The name of the repository a remote address points to: its last path segment without `.git`. The host
 * is not looked at, so an address on another host only ever keeps a repository.
 */
export function repositoryName(remoteUrl) {
  const last = remoteUrl.replace(/[?#].*$/, '').replace(/\/+$/, '').split('/').pop() ?? '';
  return last.replace(/\.git$/, '');
}

/** The databases a repository was used with. */
function databasesOf(folder) {
  const file = path.join(folder, DATABASES_FILE);
  const ids = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
  return ids.length > 0 ? ids : [UNKNOWN];
}

/**
 * Notes in a repository that it is used with a database, and that it is used now.
 *
 * @param folder - The `<name>.git` folder.
 * @param databaseId - The id this script printed for the database, when it is known.
 * @param isNew - Whether the repository was just made, so that no other database can have used it.
 */
export function noteDatabase(folder, databaseId, isNew) {
  const known = isNew ? [] : databasesOf(folder);
  const id = databaseId || UNKNOWN;
  const file = path.join(folder, DATABASES_FILE);
  if (known.includes(id) && existsSync(file)) {
    utimesSync(file, new Date(), new Date());
    return;
  }
  // Written beside it and then renamed, so that an interruption never loses the ids already there.
  writeFileSync(`${file}.new`, [...new Set([...known, id]), ''].join('\n'));
  renameSync(`${file}.new`, file);
}

/** When a repository was last used: the latest write anywhere in it, the note of its last use included. */
function lastUse(folder) {
  let latest = lstatSync(folder).mtimeMs;
  for (const entry of readdirSync(folder, { recursive: true })) {
    latest = Math.max(latest, lstatSync(path.join(folder, entry)).mtimeMs);
  }
  return latest;
}

/**
 * Deletes the repositories in `root` that were used with this database alone, are not linked in it and
 * were not used for 30 days.
 *
 * @param root - The folder that holds the `<name>.git` repositories.
 * @param databaseId - The id of the database.
 * @param linkedUrls - The remote address of every project linked in it.
 * @param now - The current time in milliseconds.
 * @returns The names of the deleted repositories.
 */
export function cleanGitRemotes(root, databaseId, linkedUrls, now = Date.now()) {
  // Without regard to case: some disks find `docs.git` for an address that says `Docs.git`.
  const kept = new Set([SEEDED, ...linkedUrls.map((url) => repositoryName(url).toLowerCase())]);
  const deleted = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const folder = path.join(root, entry.name);
    // One that cannot be read or deleted must not keep the others from being cleaned.
    try {
      // Left by a deletion that was interrupted.
      if (entry.name.endsWith(`.git${DELETING}`)) rmSync(folder, { recursive: true, force: true });
      if (!entry.name.endsWith('.git')) continue;
      const name = entry.name.slice(0, -'.git'.length);
      if (kept.has(name.toLowerCase())) continue;
      if (databasesOf(folder).some((id) => id !== databaseId)) continue;
      if (now - lastUse(folder) < MAX_IDLE_DAYS * DAY_MS) continue;
      renameSync(folder, `${folder}${DELETING}`);
      deleted.push(name);
      rmSync(`${folder}${DELETING}`, { recursive: true, force: true });
    } catch (error) {
      process.stderr.write(`Could not clean up ${folder}: ${error.message}\n`);
    }
  }
  return deleted;
}

/**
 * Asks the database who it is and which remotes its projects are linked to. Its address would not tell it
 * apart: every dev setup has the same one, also after the database was made anew.
 */
async function askDatabase(databaseUrl) {
  // `pg` is a dependency of packages/infrastructure, not of the root.
  const { Client } = createRequire(path.join(import.meta.dirname, '../../packages/infrastructure/package.json'))('pg');
  const client = new Client({ connectionString: databaseUrl });
  // Prisma keeps its tables in the schema the address names, a parameter that `pg` does not know.
  const schema = new URL(databaseUrl).searchParams.get('schema') || 'public';
  await client.connect();
  try {
    const identity = await client.query(`
      SELECT (SELECT system_identifier FROM pg_control_system()) || '-' || oid AS id
      FROM pg_database WHERE datname = current_database()`);
    const links = await client.query(`SELECT "remoteUrl" FROM ${client.escapeIdentifier(schema)}."GitRepository"`);
    return { id: `${identity.rows[0].id}-${schema}`, linkedUrls: links.rows.map((row) => row.remoteUrl) };
  } finally {
    await client.end();
  }
}

// Node gives the real path of a module, and the path it was started with may go through a symlink.
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = process.argv[2];
  const databaseUrl = process.env.ASCIIDOCOLLAB_DATABASE_URL;
  if (!root || !databaseUrl) {
    process.stderr.write('Usage: ASCIIDOCOLLAB_DATABASE_URL=… clean-git-remotes.mjs <folder>\n');
    process.exit(2);
  }
  const { id, linkedUrls } = await askDatabase(databaseUrl);
  process.stdout.write(`${id}\n`);
  const deleted = existsSync(root) ? cleanGitRemotes(root, id, linkedUrls) : [];
  if (deleted.length > 0) {
    process.stderr.write(`Deleted ${deleted.length} old git repositories that no project uses.\n`);
  }
}
