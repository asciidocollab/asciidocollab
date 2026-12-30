import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, test } from 'node:test';
import { cleanGitRemotes, noteDatabase, repositoryName } from './clean-git-remotes.mjs';

const DAY_MS = 24 * 60 * 60 * 1000;
const DATABASE = '7301-16384';
const OTHER_DATABASE = '7302-16384';
const NOW = Date.UTC(2026, 11, 30);
let root;

beforeEach(() => { root = mkdtempSync(path.join(tmpdir(), 'adc-git-remotes-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

/** Makes a repository folder used with some databases, whose files were last written so many days ago. */
function repository(name, idleDays, { refIdleDays = idleDays, databases = [DATABASE] } = {}) {
  const folder = path.join(root, name);
  const heads = path.join(folder, 'refs', 'heads');
  mkdirSync(heads, { recursive: true });
  writeFileSync(path.join(folder, 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(path.join(heads, 'main'), 'abc\n');
  databases.forEach((id, index) => noteDatabase(folder, id, index === 0));
  const at = (days) => new Date(NOW - days * DAY_MS);
  utimesSync(path.join(heads, 'main'), at(refIdleDays), at(refIdleDays));
  const noted = databases.length > 0 ? ['asciidocollab-databases'] : [];
  for (const item of [...noted, 'HEAD', 'refs/heads', 'refs', '.']) utimesSync(path.join(folder, item), at(idleDays), at(idleDays));
}

test('deletes a repository that no project uses and nothing used for 30 days', () => {
  repository('old.git', 31);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), ['old']);
  assert.deepEqual(readdirSync(root), []);
});

test('keeps a repository that a project is linked to, however old', () => {
  repository('linked.git', 400);
  repository('moved-host.git', 400);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, ['http://127.0.0.1:4020/linked.git', 'http://localhost:9/moved-host'], NOW), []);
});

test('keeps a linked repository whose address is written in another case', () => {
  repository('docs.git', 400);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, ['http://127.0.0.1:4020/Docs.git'], NOW), []);
});

test('keeps a repository that was used with another database, or with one nobody noted', () => {
  repository('other.git', 400, { databases: [OTHER_DATABASE] });
  repository('both.git', 400, { databases: [DATABASE, OTHER_DATABASE] });
  repository('not-named.git', 400, { databases: [undefined] });
  repository('from-before.git', 400, { databases: [] });
  repository('empty-note.git', 400, { databases: [] });
  writeFileSync(path.join(root, 'empty-note.git', 'asciidocollab-databases'), '');
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW + 400 * DAY_MS), []);
});

test('keeps a repository from before the databases were noted, also once it is used again', () => {
  repository('from-before.git', 400, { databases: [] });
  noteDatabase(path.join(root, 'from-before.git'), DATABASE, false);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW + 400 * DAY_MS), []);
});

test('notes the use of a repository from before, also when the database is not known', () => {
  repository('from-before.git', 400, { databases: [] });
  noteDatabase(path.join(root, 'from-before.git'), undefined, false);
  assert.equal(readFileSync(path.join(root, 'from-before.git', 'asciidocollab-databases'), 'utf8'), 'unknown\n');
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW + 400 * DAY_MS), []);
});

test('keeps a repository that was only read in the last 30 days', () => {
  repository('read.git', 400);
  noteDatabase(path.join(root, 'read.git'), DATABASE, false);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], Date.now() + 29 * DAY_MS), []);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], Date.now() + 31 * DAY_MS), ['read']);
});

test('notes a database once', () => {
  repository('new.git', 0);
  const file = path.join(root, 'new.git', 'asciidocollab-databases');
  const before = readFileSync(file, 'utf8');
  noteDatabase(path.join(root, 'new.git'), DATABASE, false);
  assert.equal(readFileSync(file, 'utf8'), before);
  assert.equal(before, `${DATABASE}\n`);
});

test('keeps a repository written to in the last 30 days, also when only a file deep inside is new', () => {
  repository('recent.git', 29);
  repository('pushed.git', 90, { refIdleDays: 2 });
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), []);
});

test('keeps the seeded handbook', () => {
  repository('handbook.git', 400);
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), []);
});

test('finishes a deletion that was interrupted', () => {
  mkdirSync(path.join(root, 'half.git.deleting', 'refs'), { recursive: true });
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), []);
  assert.deepEqual(readdirSync(root), []);
});

test('cleans the others when one cannot be deleted, also on the next start', () => {
  repository('a.git', 40);
  repository('b.git', 40);
  const heads = path.join(root, 'a.git', 'refs', 'heads');
  chmodSync(heads, 0o500);
  try {
    assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), ['a', 'b']);
    assert.deepEqual(readdirSync(root), ['a.git.deleting']);
    repository('c.git', 40);
    assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), ['c']);
  } finally {
    chmodSync(path.join(root, 'a.git.deleting', 'refs', 'heads'), 0o700);
  }
});

test('runs when it is started through a symlink', () => {
  symlinkSync(import.meta.dirname, path.join(root, 'lib'));
  const run = spawnSync(process.execPath, [path.join(root, 'lib', 'clean-git-remotes.mjs')], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /^Usage/);
});

test('leaves everything alone that is not a repository folder', () => {
  repository('notes', 400);
  writeFileSync(path.join(root, 'file.git'), '');
  symlinkSync(tmpdir(), path.join(root, 'link.git'));
  assert.deepEqual(cleanGitRemotes(root, DATABASE, [], NOW), []);
  assert.equal(readdirSync(root).length, 3);
});

test('reads the repository name from every form of address', () => {
  for (const url of [
    'http://127.0.0.1:4020/a.b-c.git', 'http://127.0.0.1:4020/a.b-c.git/', 'http://127.0.0.1:4020/a.b-c',
    'https://127.0.0.1:4020/scm/docs/a.b-c.git', 'http://user@127.0.0.1:4020/a.b-c.git?x=1#y',
  ]) assert.equal(repositoryName(url), 'a.b-c', url);
});

test('deletes nothing and fails when the database cannot be read', () => {
  repository('old.git', 400);
  const run = spawnSync(process.execPath, [path.join(import.meta.dirname, 'clean-git-remotes.mjs'), root], {
    env: { ...process.env, ASCIIDOCOLLAB_DATABASE_URL: 'postgresql://nobody:unused@127.0.0.1:1/none' },
    encoding: 'utf8',
  });
  assert.notEqual(run.status, 0);
  assert.match(run.stderr, /ECONNREFUSED/);
  assert.ok(existsSync(path.join(root, 'old.git')));
});
