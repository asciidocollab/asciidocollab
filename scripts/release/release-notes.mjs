#!/usr/bin/env node
// Checks that the repository is ready for a release, and writes its notes from CHANGELOG.md.
//
//   node scripts/release/release-notes.mjs --tag v0.9.0 --out <file>
//
// The tag is the version in every package.json, or a candidate of it such as v0.9.0-rc.1. CHANGELOG.md needs a
// section for the version. A candidate may use one that is still marked "(not released yet)"; a release may not.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const REPOSITORY = 'https://github.com/asciidocollab/asciidocollab';

/** Ends with a message for the person who makes the release. */
function refuse(message) {
  console.error(message);
  process.exit(1);
}

const { values } = parseArgs({ options: { tag: { type: 'string' }, out: { type: 'string' } } });
if (values.tag === undefined || values.out === undefined) refuse('Usage: release-notes.mjs --tag v0.9.0 --out <file>');
const parts = /^v(\d+\.\d+\.\d+)(-rc\.\d+)?$/.exec(values.tag);
if (parts === null) refuse(`${values.tag} is not a release tag. Use v0.9.0, or v0.9.0-rc.1 for a candidate.`);
const [, version, candidate] = parts;

for (const group of ['apps', 'packages']) {
  for (const name of readdirSync(join(ROOT, group))) {
    const manifest = JSON.parse(readFileSync(join(ROOT, group, name, 'package.json'), 'utf8'));
    if (manifest.version !== version) refuse(`${group}/${name} has version ${manifest.version}, but the release is ${values.tag}.`);
  }
}

const installed = /^version=(.+)$/m.exec(readFileSync(join(ROOT, 'docker/README.md'), 'utf8'))?.[1];
if (installed !== version) refuse(`docker/README.md tells people to install version=${installed}, not ${version}.`);

const sections = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8').split(/^## /m).slice(1);
const section = sections.find((text) => text.split(/\s/, 1)[0] === version);
if (section === undefined) refuse(`CHANGELOG.md has no section for ${version}.`);
const [heading, ...lines] = section.split('\n');
if (candidate === undefined && heading.includes('not released yet')) {
  refuse(`CHANGELOG.md still says that ${version} is not released yet.`);
}

/**
 * The text as a release page needs it. The page has no folder, so a link to a page of the repository gets its address
 * at this tag. It also shows every line break, so the lines of a paragraph or a list item are joined.
 */
function forReleasePage(text) {
  return text
    .replaceAll(/\]\((?!https?:|mailto:|#)/g, `](${REPOSITORY}/blob/${values.tag}/`)
    .replaceAll(/^(?!#|\|).+(?:\n(?! *(?:[-*>] |#+ |\||\d+\. )).+)+/gm, (block) => block.replaceAll(/\n */g, ' '));
}

// The odd parts are code blocks, which stay as they are.
const changes = lines
  .join('\n')
  .trim()
  .split(/^( *```[^]*?^ *```)$/m)
  .map((part, index) => (index % 2 === 0 ? forReleasePage(part) : part))
  .join('');
const guide = `${REPOSITORY}/blob/${values.tag}/docker/README.md`;
writeFileSync(
  values.out,
  `${candidate === undefined ? '' : `A candidate for ${version}, for trying it out.\n\n`}${changes}

## Install or upgrade

Download this version and check it:

\`\`\`bash
version=${values.tag.slice(1)}
curl -fLO "${REPOSITORY}/releases/download/v$version/asciidocollab-$version.tar.gz"
curl -fLO "${REPOSITORY}/releases/download/v$version/asciidocollab-$version.tar.gz.sha256"
sha256sum --check "asciidocollab-$version.tar.gz.sha256"
\`\`\`

Then follow the guide to [install](${guide}#2-deploy) it or to [upgrade](${guide}#upgrading) to it.

The files whose names start with \`dictionary-\` are the source of the German, Italian and Ukrainian spelling dictionaries, which are under the GNU General Public License. You do not need them to run AsciiDoCollab.
`,
);
