#!/usr/bin/env node
/**
 * Extract the setting tables of the renderer's theme documentation into `data/theme-docs.json`.
 *
 * The vendored gem ships no documentation, only a pointer to the site, and its two theme files show
 * neither which words a setting accepts nor most of the settings that exist. The tables on the
 * documentation pages do. This script reads them from the archive of the release tag the vendored gem
 * was built from.
 *
 * It is run BY HAND, after a renderer upgrade, because it needs the network. No build and no check
 * runs it: they read the committed file. The archive is data from outside. It is compared with a
 * recorded checksum before anything reads it, it is unpacked into a new empty directory, only its
 * `.adoc` pages are read, and nothing in it is run.
 *
 * A term, a key or a link this script does not know stops it. A documentation change must be looked
 * at, never dropped silently.
 *
 * Usage:
 *   node scripts/generate-theme-docs.mjs
 *   node scripts/generate-theme-docs.mjs --archive <downloaded archive>
 *   node scripts/generate-theme-docs.mjs --from <directory of .adoc pages> --output <file>
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

/** The release the vendored gem is built from; `generate-theme-facts.mjs` refuses another. */
const VERSION = '2.3.24';
const ARCHIVE_URL = `https://github.com/asciidoctor/asciidoctor-pdf/archive/refs/tags/v${VERSION}.tar.gz`;
const ARCHIVE_SHA256 = '354dd0321710440a0b0e740b14135712cdd27e9faf92301360d659b12de80e62';
const PAGES_IN_ARCHIVE = `asciidoctor-pdf-${VERSION}/docs/modules/theme/pages`;
const DEFAULT_OUTPUT = join(dirname(fileURLToPath(import.meta.url)), 'data/theme-docs.json');

/** What the first line of every setting table reads. */
const TABLE_HEADER = '|Key |Value Type |Example';

/** The names a placeholder in a documented key stands for, where the renderer fixes them. */
const FIXED_NAMES = {
  '<n>': ['1', '2', '3', '4', '5', '6'],
  '<side>': ['recto', 'verso'],
  '<position>': ['left', 'center', 'right'],
  '(recto|verso)': ['recto', 'verso'],
};
/** The placeholders whose name the author chooses, or picks from an open list. They stay in the key. */
const OPEN_NAMES = new Set(['<name>', '<type>']);
/** Finds either, in a documented key. */
const PLACEHOLDER = /(<[a-z]+>|\([a-z]+\|[a-z]+\))/;

/** Value terms that name a list of words, and the place in the documentation that lists them. */
const WORD_LISTS = {
  'Block alignment': ['blocks.adoc', 'align'],
  'Border style': ['blocks.adoc', 'border-style'],
  'End placement': ['tables.adoc', 'end'],
  'Font style': ['text.adoc', 'font-style'],
  'Grid style': ['tables.adoc', 'grid-style'],
  'Text alignment': ['text.adoc', 'text-align'],
  'Text decoration': ['text.adoc', 'decoration'],
  'Text transform': ['text.adoc', 'transform'],
};

/** Every other value term the tables use, and the kind of value it means. */
const TERM_KINDS = {
  '<icon set>-<icon name>': 'icon',
  Array: 'array',
  Boolean: 'flag',
  Color: 'color',
  'Column specs triple': 'columns',
  'Font family name': 'font-family',
  'Font size': 'font-size',
  'font-size': 'font-size',
  'image macro': 'image',
  Integer: 'integer',
  'Integers (space-separated)': 'integers',
  'Language code': 'language',
  Map: 'map',
  Measurement: 'measurement',
  'Named size': 'page-size',
  Number: 'number',
  path: 'path',
  'Quoted AsciiDoc string': 'asciidoc',
  'Quoted string': 'text',
  'Start page': 'start-page',
  String: 'text',
  'Unicode escape ranges': 'unicode-ranges',
  flag: 'flag',
  'fit-content(percentage)': 'fit-content',
};

/** Words some tables write without the backticks that mark a word everywhere else. */
const BARE_WORDS = new Set(['auto', 'bottom', 'inherit', 'none', 'normal', 'top']);

/**
 * Tables whose heading does not give the category of their keys, by page and anchor. Role properties
 * belong to a named role, the caption table repeats the word in its keys, and three pages document a
 * key that has no category.
 */
const CATEGORIES = {
  'extends.adoc': '',
  'quotes.adoc': '',
  'role.adoc#role': 'role-<name>',
  'block-image.adoc#caption': 'image',
};
/** The one key without a category in a table that has one. */
const TOP_LEVEL_KEYS = new Set(['title-page.adoc#title-page title-page']);

/** The flat name the renderer gives a dotted or hyphenated key. Every character keeps its place. */
const flatten = (key) => key.replaceAll(/[.-]/g, '_');

/** Escape text for use inside a regular expression. */
const escapeRegExp = (text) => text.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);

/** Replace every link macro with its label, and undo the escapes a table cell needs. */
function withoutLinks(cell) {
  return cell
    .replaceAll(/(?:xref:|https?:)[^\s[]*\[((?:\\]|[^\]])*)]/g, '$1')
    .replaceAll(/<<[^,>]+,([^>]+)>>/g, '$1')
    .replaceAll(String.raw`\]`, ']')
    .replaceAll('^', '')
    .trim();
}

/** Split `text` at `separator` where no square bracket is open. */
function splitOutsideBrackets(text, separator) {
  const parts = [''];
  let depth = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (depth === 0 && text.startsWith(separator, index)) {
      parts.push('');
      index += separator.length - 1;
      continue;
    }
    if (text[index] === '[') depth += 1;
    if (text[index] === ']') depth -= 1;
    parts[parts.length - 1] += text[index];
  }
  return parts.map((part) => part.trim());
}

/** The words a section of a page defines with a description list, without those it limits to captions. */
function wordsOf(pages, [page, anchor]) {
  const lines = pages[page]?.split('\n') ?? [];
  const start = lines.indexOf(`[#${anchor}]`);
  if (start === -1) throw new Error(`${page} has no section #${anchor}, which lists words of a value type.`);
  const words = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\[#/.test(line)) break;
    const term = /^([a-z][a-z_-]*):: *(.*)$/.exec(line);
    if (term !== null && !term[2].startsWith('*Only applies')) words.push(term[1]);
  }
  if (words.length === 0) throw new Error(`${page}#${anchor} lists no words.`);
  return words;
}

/** Read one alternative of a value cell, with every word it means. */
function readAlternative(text, pages, where) {
  // The closing quotes of a word are in front of its argument: `fit-content`(percentage).
  const plain = text.replaceAll('`', '');
  if (WORD_LISTS[plain] !== undefined) return { kind: 'choice', words: wordsOf(pages, WORD_LISTS[plain]) };
  if (TERM_KINDS[plain] !== undefined) return { kind: TERM_KINDS[plain] };
  if (/^`[^`]+`$/.test(text) || BARE_WORDS.has(plain)) return { kind: 'choice', words: [plain] };

  const list = /^([^[]*)\[(.*)]$/.exec(plain);
  if (list === null) throw new Error(`${where}: unknown value type "${text}".`);
  const [, each, content] = list;
  // `[top | middle | bottom, Measurement]`: a value of its own for every place in the list.
  if (each === '') {
    const places = splitOutsideBrackets(content, ',').map((place) =>
      readAlternatives(place.split('{vbar}').map((word) => word.trim()), pages, where, true),
    );
    return { kind: 'tuple', places };
  }
  const parts = content === '' ? [] : content.split(',').map((part) => part.trim());
  return {
    kind: 'list',
    of: readAlternative(each, pages, where),
    ...(parts.length === 0 ? {} : { parts: parts.map((part) => part.replace(/ *\(n\/a\)$/, '')) }),
    ...(parts.some((part) => part.endsWith('(n/a)'))
      ? { withoutEffect: parts.filter((part) => part.endsWith('(n/a)')).map((part) => part.replace(/ *\(n\/a\)$/, '')) }
      : {}),
  };
}

/** Read the alternatives of a value cell and join all words into one choice. */
function readAlternatives(alternatives, pages, where, allWords = false) {
  const kinds = [];
  const words = [];
  for (const alternative of alternatives) {
    const known = TERM_KINDS[alternative] !== undefined || alternative.includes('`');
    const read = readAlternative(allWords && !known ? `\`${alternative}\`` : alternative, pages, where);
    if (read.kind === 'choice') words.push(...read.words);
    else if (!kinds.some((kind) => JSON.stringify(kind) === JSON.stringify(read))) kinds.push(read);
  }
  return words.length === 0 ? kinds : [{ kind: 'choice', words }, ...kinds];
}

/** Read a value cell: what the setting accepts, and its default when it has one. */
function readValueCell(cell, pages, where) {
  const text = cell.replace(/ \+$/, '');
  // The one setting whose documentation says only that it is always off.
  if (text.startsWith('Implicitly set to')) return { accepts: [{ kind: 'choice', words: ['none'] }] };
  const [types, defaults] = text.split(/ *\+? *\(default: /);
  const accepts = readAlternatives(
    splitOutsideBrackets(withoutLinks(types).replaceAll(' or ', ' {vbar} '), '{vbar}'),
    pages,
    where,
  );
  const written = defaults?.replace(/\)$/, '').trim();
  if (written === undefined || written === '_not set_') return { accepts };
  if (written === '_inherit_') return { accepts, inherited: true };
  return { accepts, default: written.replaceAll(/^[_`]+|[_`]+$/g, '').replaceAll(/\\(?=[&{])/g, '').replaceAll('{vbar}', '|') };
}

/** Read a key cell: the name, the place that explains it, and where a role property applies. */
function readKeyCell(cell, page, anchor) {
  const link = /^<<([^,>]+)(?:,(.*))?>>$/.exec(cell);
  if (link !== null) return { name: link[2] ?? link[1], page, anchor: link[1] };
  const xref = /^xref:([\w-]+\.adoc)#([\w-]+)\[(.*)]$/.exec(cell);
  if (xref !== null) return { name: xref[3].replaceAll('{vbar}', '|'), page: xref[1], anchor: xref[2] };
  const role = /^(\S+) \+ \(([ip, ]+)\)$/.exec(cell);
  if (role !== null) return { name: role[1], page, anchor, appliesTo: role[2].split(/, */) };
  return { name: cell, page, anchor };
}

/** Every key an example sets, dotted the way the example nests it. */
function exampleKeys(example) {
  const keys = [];
  const walk = (node, prefix) => {
    for (const [rawKey, value] of Object.entries(node)) {
      const key = `${prefix}${rawKey.replaceAll('_', '-')}`;
      keys.push(key);
      if (value !== null && typeof value === 'object' && !Array.isArray(value)) walk(value, `${key}.`);
    }
  };
  const parsed = parse(example.replace(/^\[source\]\n/, ''), { logLevel: 'error' });
  // One setting has a dash instead of an example.
  if (parsed !== null && typeof parsed === 'object') walk(parsed, '');
  return keys;
}

/**
 * Where a documented name sits in the example beside it, dotted as the example nests it.
 *
 * The heading of a table writes its category with hyphens only (`title-page-logo`), which does not say
 * where one part ends and the next begins. The example does.
 *
 * @returns The dotted key, with its placeholders, or undefined when the example shows another setting.
 */
function nestedByExample(documented, example) {
  const placeholders = [];
  const pattern = documented
    .split(PLACEHOLDER)
    .map((part) => {
      if (FIXED_NAMES[part] === undefined && !OPEN_NAMES.has(part)) return escapeRegExp(flatten(part));
      placeholders.push(part);
      return FIXED_NAMES[part] === undefined ? '([a-z0-9_]+?)' : `(${FIXED_NAMES[part].join('|')})`;
    })
    .join('');
  const matcher = new RegExp(`^${pattern}$`, 'd');
  for (const key of exampleKeys(example)) {
    const found = matcher.exec(flatten(key));
    if (found === null) continue;
    // From the end, so that the places of the earlier ones stay right.
    return placeholders.reduceRight((template, placeholder, index) => {
      const [from, to] = found.indices[index + 1];
      return template.slice(0, from) + placeholder + template.slice(to);
    }, key);
  }
  return undefined;
}

/** One key for each name a `<n>`, `<side>` or `<position>` stands for. */
function withFixedNames(key) {
  const placeholder = Object.keys(FIXED_NAMES).find((name) => key.includes(name));
  if (placeholder === undefined) return [key];
  return FIXED_NAMES[placeholder].flatMap((name) => withFixedNames(key.replace(placeholder, name)));
}

/** The cells of the setting table that starts below line `from`, in threes. */
function tableRows(lines, from, where) {
  const cells = [];
  let index = from;
  for (; lines[index] !== '|==='; index += 1) {
    if (index >= lines.length) throw new Error(`${where}: the table has no end.`);
    if (lines[index].startsWith('|')) cells.push([lines[index].slice(1)]);
    else if (cells.length > 0 && !lines[index].startsWith('//')) cells.at(-1).push(lines[index]);
  }
  if (cells.length % 3 !== 0) throw new Error(`${where}: a row of the table has not three cells.`);
  const inline = (cell) => cell.filter((line) => line !== '').join(' ');
  const rows = [];
  for (let first = 0; first < cells.length; first += 3) {
    rows.push({ key: inline(cells[first]), value: inline(cells[first + 1]), example: cells[first + 2].join('\n') });
  }
  return rows;
}

/** Every setting one page documents. */
function settingsOf(page, pages) {
  const lines = pages[page].split('\n');
  const settings = [];
  let anchor;
  let category;
  for (const [index, line] of lines.entries()) {
    const heading = /^==+ (.*)$/.exec(line);
    if (heading !== null) {
      category = heading[1];
      anchor = /^\[#([\w-]+)]$/.exec(lines[index - 1])?.[1];
    }
    if (line !== TABLE_HEADER) continue;
    const where = anchor === undefined ? page : `${page}#${anchor}`;
    const rows = tableRows(lines, index + 1, where).map((row) => {
      const { name, ...documentation } = readKeyCell(row.key, page, anchor);
      const parent = TOP_LEVEL_KEYS.has(`${where} ${name}`)
        ? ''
        : (CATEGORIES[where] ?? category ?? exampleKeys(row.example)[0]);
      const documented = parent === '' ? name : `${parent}-${name}`;
      const value = readValueCell(row.value, pages, `${where} ${name}`);
      return { name, parent, nested: nestedByExample(documented, row.example), value, documentation };
    });
    // A row whose example shows another setting is nested as the rows around it are.
    const sibling = rows.find(({ nested, parent }) => nested !== undefined && parent !== '');
    for (const { name, parent, nested, value, documentation } of rows) {
      const prefix = parent === '' ? '' : sibling?.nested.slice(0, parent.length + 1);
      if (nested === undefined && prefix === undefined) throw new Error(`${where} ${name}: no example shows its place.`);
      for (const key of withFixedNames(nested ?? `${prefix}${name}`)) settings.push({ key, ...value, ...documentation });
    }
  }
  return settings;
}

/** Whether a page has a place with this name, in either form AsciiDoc writes one. */
function hasAnchor(text, anchor) {
  return text.includes(`[#${anchor}]`) || text.includes(`[[${anchor}]]`);
}

/** Read the documentation pages into the committed form. */
function extract(pages) {
  const settings = Object.keys(pages)
    .toSorted((a, b) => (a < b ? -1 : 1))
    .flatMap((page) => settingsOf(page, pages));
  if (settings.length === 0) throw new Error('No setting table found in the documentation pages.');

  const seen = new Map();
  for (const { key, page, anchor } of settings) {
    const flat = flatten(key);
    if (seen.has(flat)) throw new Error(`${key} is documented twice: as ${seen.get(flat)} and on ${page}.`);
    seen.set(flat, key);
    if (pages[page] === undefined || (anchor !== undefined && !hasAnchor(pages[page], anchor))) {
      throw new Error(`${key} is explained at ${page}#${anchor}, which does not exist.`);
    }
  }
  settings.sort((a, b) => (a.key < b.key ? -1 : 1));
  return settings;
}

/** The archive of the release, from the network. */
async function download() {
  const response = await fetch(ARCHIVE_URL);
  if (!response.ok) throw new Error(`${ARCHIVE_URL} answered ${response.status}.`);
  return Buffer.from(await response.arrayBuffer());
}

/** Compare an archive with the recorded checksum, then unpack its documentation pages. */
function unpackPages(archive, directory) {
  const checksum = createHash('sha256').update(archive).digest('hex');
  if (checksum !== ARCHIVE_SHA256) {
    throw new Error(`The archive is not the recorded one: expected ${ARCHIVE_SHA256}, received ${checksum}.`);
  }
  const file = join(directory, 'archive.tar.gz');
  writeFileSync(file, archive);
  execFileSync('tar', ['--extract', '--gzip', '--file', file, '--directory', directory, PAGES_IN_ARCHIVE]);
  return join(directory, PAGES_IN_ARCHIVE);
}

/** The value of a `--name value` argument. */
function argument(name) {
  const at = process.argv.indexOf(name);
  return at === -1 ? undefined : process.argv[at + 1];
}

const work = mkdtempSync(join(tmpdir(), 'theme-docs-'));
try {
  const archive = argument('--archive');
  const from = argument('--from') ?? unpackPages(archive === undefined ? await download() : readFileSync(archive), work);
  const pages = {};
  for (const name of readdirSync(from)) {
    if (name.endsWith('.adoc')) pages[name] = readFileSync(join(from, name), 'utf8');
  }
  const settings = extract(pages);
  // One setting on a line, so that a renderer upgrade shows in a diff which settings changed.
  const body = settings.map((setting) => `    ${JSON.stringify(setting)}`).join(',\n');
  const output = argument('--output') ?? DEFAULT_OUTPUT;
  writeFileSync(output, `{\n  "version": "${VERSION}",\n  "settings": [\n${body}\n  ]\n}\n`);
  process.stdout.write(`${settings.length} documented settings written to ${output}.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  rmSync(work, { recursive: true, force: true });
}
