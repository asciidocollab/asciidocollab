/**
 * The long comparison with Asciidoctor, started by hand (it checks no fixed set, so it is no test):
 *
 *   pnpm --filter @asciidocollab/web tool:compare-asciidoctor --kind=regions --seed=7 --seconds=60 --before=origin/main
 *
 *   --kind       plain, regions, includes, books, rare, chapters, values, or files: the repository's own documents with
 *                random edits
 *   --seed       decides the documents; a run with the same seed makes the same ones in the same order
 *   --seconds    how long to go on
 *   --before     a git revision: every document its code reads right and this code reads wrong is printed
 *   --only       the index of one document, to print all that was found in it
 *   --show       how many of the other differences to print for each measure (default 3)
 *
 * It exits with 1 when a document was right before and is wrong now, and with 2 when it could not compare.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';
import { answer, IncludeFolder } from './asciidoctor-answers.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB = path.join(HERE, '..', '..');
const ROOT = path.join(WEB, '..', '..');

const KINDS = ['plain', 'regions', 'includes', 'books', 'rare', 'chapters', 'values', 'files'];

/** Ends the run because it cannot compare anything. */
function refuse(reason) {
  console.error(reason);
  process.exit(2);
}

function readOptions() {
  try {
    return parseArgs({
      // pnpm hands on the `--` that some write before the options.
      args: process.argv.slice(2).filter((argument) => argument !== '--'),
      options: {
        kind: { type: 'string', default: 'plain' },
        seed: { type: 'string', default: '1' },
        seconds: { type: 'string', default: '60' },
        before: { type: 'string' },
        only: { type: 'string' },
        show: { type: 'string', default: '3' },
      },
    }).values;
  } catch (error) {
    return refuse(error.message);
  }
}

const options = readOptions();
if (!KINDS.includes(options.kind)) refuse(`--kind is one of ${KINDS.join(', ')}, not ${options.kind}`);
for (const name of ['seed', 'seconds', 'only', 'show']) {
  if (options[name] !== undefined && !/^\d+$/.test(options[name])) refuse(`--${name} is a whole number, not ${options[name]}`);
}

const scratch = mkdtempSync(path.join(tmpdir(), 'asciidoctor-comparison-run-'));
const folder = new IncludeFolder();
process.on('exit', () => {
  folder.remove();
  rmSync(scratch, { recursive: true, force: true });
});

/** Builds the TypeScript of this folder as it is below a root, with the sources there, and loads it. */
async function loadAgainst(root, name) {
  const outfile = path.join(scratch, `${name}.mjs`);
  await build({
    entryPoints: [path.join(root, 'apps/web/tests/asciidoctor-comparison/run-entry.ts')],
    outfile,
    bundle: true,
    format: 'esm',
    platform: 'node',
    logLevel: 'error',
    alias: { '@': path.join(root, 'apps/web/src'), '@asciidocollab/asciidoc-core': path.join(root, 'packages/asciidoc-core/src/index.ts') },
    nodePaths: [path.join(WEB, 'node_modules')],
  });
  return import(pathToFileURL(outfile).href);
}

/** The sources of a revision, copied out of git without touching the working tree. */
function sourcesOf(revision) {
  const root = path.join(scratch, 'before');
  mkdirSync(root);
  const archive = execFileSync('git', ['-C', ROOT, 'archive', revision, 'packages/asciidoc-core/src', 'apps/web/src/lib', 'apps/web/tests/asciidoctor-comparison'], { maxBuffer: 2 ** 30 });
  execFileSync('tar', ['-x', '-C', root], { input: archive });
  return root;
}

async function loadRevision(revision) {
  try {
    return await loadAgainst(sourcesOf(revision), 'before');
  } catch (error) {
    return refuse(`${revision} cannot be compared: it is no revision here, or older than this comparison.\n${error.message}`);
  }
}

const now = await loadAgainst(ROOT, 'now');
const before = options.before ? await loadRevision(options.before) : null;
const seed = Number(options.seed);

/** The documents of the run: invented ones, or the repository's own as they are while someone edits them. */
function documentMaker() {
  if (options.kind !== 'files') return (index) => now.makeDocument(options.kind, seed, index);
  const names = execFileSync('git', ['-C', ROOT, 'ls-files', '*.adoc'], { encoding: 'utf8' }).trim().split('\n');
  const texts = [...new Set(names.map((name) => readFileSync(path.join(ROOT, name), 'utf8')))];
  // The files as they stand come first.
  return (index) => ({ text: index < texts.length ? texts[index] : now.editedText(texts, seed, index), attributes: {}, files: {} });
}

const measured = now.measuresOf(options.kind);
const make = documentMaker();
const totals = { documents: 0, crashes: 0 };
const wrong = { reader: { documents: 0 }, before: { documents: 0 } };
/** What an older revision reads with. Some had two readers, of which the features asked one or the other. */
const readersBefore = before === null ? [] : Object.values(before.READERS ?? { reader: before.readWithBlockReader });
const shown = {};
let losses = 0;

function report(heading, index, document, measure, found, expected) {
  console.log(`${heading} --kind=${options.kind} --seed=${seed} --only=${index} (${measure})\n  document    ${JSON.stringify(document)}\n  found       ${JSON.stringify(found)}\n  Asciidoctor ${JSON.stringify(expected)}`);
}

function count(name, measures) {
  if (measures.length > 0) wrong[name].documents++;
  for (const measure of measures) wrong[name][measure] = (wrong[name][measure] ?? 0) + 1;
}

async function compare(index) {
  const document = make(index);
  const expected = await answer(document, folder);
  totals.documents++;
  if ('crash' in expected) {
    totals.crashes++;
    return;
  }
  // What the older revision was right about, of what its readers say anything about.
  const answersBefore = readersBefore.flatMap((read) => {
    const reading = read(document);
    const differs = now.differences(reading, expected, measured);
    return measured.filter((measure) => (reading[measure] ?? null) !== null).map((measure) => ({ measure, isRight: !differs.includes(measure) }));
  });
  const isRightBefore = (measure) => answersBefore.some((one) => one.measure === measure && one.isRight);
  count('before', [...new Set(answersBefore.map(({ measure }) => measure))].filter((measure) => !isRightBefore(measure)));
  const reading = now.readWithBlockReader(document);
  const differs = now.differences(reading, expected, measured);
  count('reader', differs);
  if (options.only) console.log(JSON.stringify(reading, null, 1));
  for (const measure of differs) {
    const isLoss = isRightBefore(measure);
    if (isLoss) losses++;
    if (isLoss || (shown[measure] = (shown[measure] ?? 0) + 1) <= Number(options.show)) report(isLoss ? 'RIGHT BEFORE, WRONG NOW' : 'DIFFERS', index, document, measure, reading[measure], expected[measure]);
  }
  if (options.only) console.log(document.text, '\nAsciidoctor', JSON.stringify(expected, null, 1));
}

if (options.only) await compare(Number(options.only));
else for (let index = 0, end = Date.now() + Number(options.seconds) * 1000; Date.now() < end; index++) await compare(index);
console.log(JSON.stringify({ kind: options.kind, seed, ...totals, wrong, rightBeforeAndWrongNow: before ? losses : 'not compared' }));
if (totals.documents === totals.crashes) refuse('No document was compared.');
process.exitCode = losses > 0 ? 1 : 0;
