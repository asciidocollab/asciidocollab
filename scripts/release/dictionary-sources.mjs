#!/usr/bin/env node
// Downloads the source of the spelling dictionaries that are under the GPL, to publish it with a release.
//
//   node scripts/release/dictionary-sources.mjs --out <folder>
//
// A file that is not the one that was checked stops the release.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { DICTIONARIES } from '../../apps/web/scripts/lib/dictionary-notices.mjs';

const { values } = parseArgs({ options: { out: { type: 'string' } } });
if (values.out === undefined) throw new Error('Usage: dictionary-sources.mjs --out <folder>');
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

for (const { language, copy } of DICTIONARIES) {
  if (copy === undefined) continue;
  const file = join(out, copy.file);
  execFileSync('curl', ['-fsSL', '--retry', '5', '--retry-all-errors', '--max-time', '300', '-o', file, copy.url], { stdio: 'inherit' });
  const found = createHash('sha256').update(readFileSync(file)).digest('hex');
  if (found !== copy.sha256) throw new Error(`The source of the ${language} dictionary at ${copy.url} changed: its SHA-256 is ${found}.`);
  console.log(file);
}
