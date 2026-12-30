/**
 * Compares what the block reader keeps of a document while it is edited with a reading from the first line, for as long
 * as it is told (the suite of `packages/asciidoc-core` does the same for a few books):
 *
 *   pnpm --filter @asciidocollab/web tool:compare-kept --seed=7 --seconds=60 --piece=2
 *
 *   --seed       decides the books; a run with the same seed makes the same ones in the same order
 *   --seconds    how long to go on
 *   --piece      how many lines a piece has at least, in place of the number in the code: with small pieces a short
 *                book has many borders between them
 *   --only       the index of one book, to print all of its steps
 *
 * It exits with 1 when something was different, and with 2 when it could not compare.
 */

import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { build } from 'esbuild';

const CORE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'packages', 'asciidoc-core');
const PIECE = /(?<=const LINES_IN_PIECE = )\d+/;

const { values: options } = parseArgs({
  // pnpm hands on the `--` that some write before the options.
  args: process.argv.slice(2).filter((argument) => argument !== '--'),
  options: { seed: { type: 'string', default: '1' }, seconds: { type: 'string', default: '60' }, piece: { type: 'string' }, only: { type: 'string' } },
});
for (const [name, value] of Object.entries(options)) {
  if (/^\d+$/.test(value)) continue;
  console.error(`--${name} is a whole number, not ${value}`);
  process.exit(2);
}

const withPieceSize = {
  name: 'piece-size',
  setup(builder) {
    builder.onLoad({ filter: /[\\/]reader[\\/]piece-run\.ts$/ }, ({ path: file }) => {
      const contents = readFileSync(file, 'utf8');
      if (!PIECE.test(contents)) throw new Error('The size of a piece is not where it was.');
      return { contents: options.piece === undefined ? contents : contents.replace(PIECE, options.piece), loader: 'ts' };
    });
  },
};

const scratch = mkdtempSync(path.join(tmpdir(), 'kept-against-fresh-'));
process.on('exit', () => rmSync(scratch, { recursive: true, force: true }));
const outfile = path.join(scratch, 'compare.mjs');
await build({ entryPoints: [path.join(CORE, 'tests', 'reader', 'kept-against-fresh.ts')], outfile, bundle: true, format: 'esm', platform: 'node', logLevel: 'error', plugins: [withPieceSize] });
const { compareKeptWithFresh } = await import(pathToFileURL(outfile).href);

const seed = Number(options.seed);
const totals = { books: 0, checks: 0, linesKept: 0, linesFresh: 0, different: 0 };

function compare(index) {
  const { checks, linesKept, linesFresh, difference } = compareKeptWithFresh(seed, index);
  totals.books++;
  totals.checks += checks;
  totals.linesKept += linesKept;
  totals.linesFresh += linesFresh;
  if (difference === null) return;
  totals.different++;
  if (totals.different > 3) return;
  const { what, kept, fresh, steps } = difference;
  const short = (value) => JSON.stringify(value)?.slice(0, options.only ? undefined : 600);
  console.log(`DIFFERENT --seed=${seed} --only=${index}${options.piece ? ` --piece=${options.piece}` : ''}\n  ${what}\n  kept  ${short(kept)}\n  fresh ${short(fresh)}`);
  if (options.only) console.log(JSON.stringify(steps.slice(-2), null, 1));
}

if (options.only) compare(Number(options.only));
else for (let index = 0, end = Date.now() + Number(options.seconds) * 1000; Date.now() < end; index++) compare(index);
console.log(JSON.stringify({ seed, piece: options.piece ?? 'as in the code', ...totals }));
if (totals.checks === 0) {
  console.error('Nothing was compared.');
  process.exitCode = 2;
} else process.exitCode = totals.different > 0 ? 1 : 0;
