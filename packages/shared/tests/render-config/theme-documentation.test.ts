/**
 * @file The setting tables read from the renderer's documentation: the script that reads them, and the
 * committed result. The script runs as a process on small pages written here, so nothing needs the network.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const PACKAGE_ROOT = path.join(__dirname, '../..');
const SCRIPT = path.join(PACKAGE_ROOT, 'scripts/generate-theme-docs.mjs');

/** One documented setting as the committed file holds it. */
interface DocumentedSetting {
  key: string;
  accepts: { kind: string; words?: string[] }[];
  default?: string;
  inherited?: boolean;
  page: string;
  anchor?: string;
  appliesTo?: string[];
}

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(tmpdir(), 'theme-docs-test-'));
});
afterEach(() => rmSync(directory, { recursive: true, force: true }));

/** Run the script with these arguments, writing into the test's directory. */
function run(...options: string[]) {
  const output = path.join(directory, 'out.json');
  const result = spawnSync(process.execPath, [SCRIPT, ...options, '--output', output], { encoding: 'utf8' });
  const written: { version: string; settings: DocumentedSetting[] } | undefined = existsSync(output)
    ? JSON.parse(readFileSync(output, 'utf8'))
    : undefined;
  return { status: result.status, message: result.stderr, written };
}

/** Read the settings of these pages. */
function read(pages: Record<string, string>) {
  for (const [name, text] of Object.entries(pages)) writeFileSync(path.join(directory, name), text);
  return run('--from', directory);
}

/** A page with one table of one row. */
const page = (heading: string, key: string, value: string, example: string) =>
  `= Page\n\n${heading}\n\n[cols="3,4,5a"]\n|===\n|Key |Value Type |Example\n\n|${key}\n|${value}\n|[source]\n${example}\n|===\n`;

describe('reading the setting tables of the documentation', () => {
  it('unpacks no archive but the recorded one', () => {
    const archive = path.join(directory, 'other.tar.gz');
    writeFileSync(archive, 'something else');
    const { status, message, written } = run('--archive', archive);
    expect({ status, written }).toEqual({ status: 1, written: undefined });
    expect(message).toMatch(/^The archive is not the recorded one: expected [\da-f]{64}, received [\da-f]{64}\.$/m);
  });

  it('reads what a setting accepts, its default and where it is explained', () => {
    const { written } = read({
      'page.adoc': `${page(
        '[#page]\n== page',
        '<<zoom,initial-zoom>>',
        '`Fit` {vbar} `FitH` {vbar} xref:measurement-units.adoc[Measurement] +\n(default: `FitH`)',
        'page:\n  initial-zoom: Fit',
      )}\n[#zoom]\n=== Zoom\n`,
    });
    expect(written?.settings).toEqual([
      {
        key: 'page.initial-zoom',
        accepts: [{ kind: 'choice', words: ['Fit', 'FitH'] }, { kind: 'measurement' }],
        default: 'FitH',
        page: 'page.adoc',
        anchor: 'zoom',
      },
    ]);
  });

  it('nests a key as the example beside it does', () => {
    const { written } = read({
      'title-page.adoc': page('[#logo]\n== title-page-logo', 'top', '`auto`', 'title-page:\n  logo:\n    top: 25%'),
    });
    expect(written?.settings.map(({ key }) => key)).toEqual(['title-page.logo.top']);
  });

  it('gives each heading level a key, and keeps a name the author chooses open', () => {
    const { written } = read({
      'heading.adoc': page('[#level]\n== heading-h<n>', 'line-height', '`auto`', 'heading:\n  h2-line-height: 1'),
      'role.adoc': page('[#role]\n== role', 'border-width +\n(i)', '`auto`', 'role:\n  found:\n    border-width: 1'),
    });
    expect(written?.settings.map(({ key }) => key)).toEqual([
      ...[1, 2, 3, 4, 5, 6].map((level) => `heading.h${level}-line-height`),
      'role.<name>.border-width',
    ]);
    expect(written?.settings.at(-1)?.appliesTo).toEqual(['i']);
  });

  it.each([
    ['a value type it does not know', { 'a.adoc': page('[#a]\n== a', 'b', 'Mystery', 'a:\n  b: 1') }, 'unknown value type "Mystery"'],
    ['a link to a place that does not exist', { 'a.adoc': page('[#a]\n== a', '<<gone,b>>', '`x`', 'a:\n  b: x') }, 'a.adoc#gone, which does not exist'],
    ['a setting documented twice', { 'a.adoc': page('[#a]\n== a', 'b', '`x`', 'a:\n  b: x'), 'c.adoc': page('[#a]\n== a', 'b', '`x`', 'a:\n  b: x') }, 'documented twice'],
    ['a row that is not whole', { 'a.adoc': '[#a]\n== a\n|Key |Value Type |Example\n|b\n|`x`\n|===\n' }, 'not three cells'],
    ['a table without an end', { 'a.adoc': '[#a]\n== a\n|Key |Value Type |Example\n|b\n' }, 'has no end'],
    ['a key whose place no example shows', { 'a.adoc': page('[#a]\n== a', 'b', '`x`', 'c: 1') }, 'no example shows its place'],
    ['pages without any table', { 'a.adoc': '= Empty\n' }, 'No setting table'],
  ])('stops at %s, and writes nothing', (_case, pages, message) => {
    const result = read(Object.fromEntries(Object.entries(pages)));
    expect(result.status).toBe(1);
    expect(result.message).toContain(message);
    expect(result.written).toBeUndefined();
  });

  it('refuses an archive that is not the recorded one', () => {
    const archive = path.join(directory, 'other.tar.gz');
    writeFileSync(archive, 'something else');
    const result = run('--archive', archive);
    expect(result.status).toBe(1);
    expect(result.message).toContain('not the recorded one');
    expect(result.written).toBeUndefined();
  });
});

describe('the committed documentation of the settings', () => {
  const documented: { version: string; settings: DocumentedSetting[] } = JSON.parse(
    readFileSync(path.join(PACKAGE_ROOT, 'scripts/data/theme-docs.json'), 'utf8'),
  );
  const setting = (key: string) => documented.settings.find((candidate) => candidate.key === key);

  // Literals below are read off the documentation of the release, not off the file.
  it('holds every table of the release', () => {
    expect(documented.version).toBe('2.3.24');
    expect(documented.settings).toHaveLength(700);
  });

  it.each([
    ['heading.h2-text-transform', ['capitalize', 'lowercase', 'none', 'smallcaps', 'uppercase']],
    ['page.layout', ['landscape', 'portrait']],
    ['table.grid-style', ['dashed', 'dotted', 'solid']],
    ['image.caption.align', ['center', 'left', 'right', 'inherit']],
    ['table.align', ['center', 'left', 'right']],
  ])('lists the words of %s', (key, words) => {
    expect(setting(key)?.accepts[0]).toEqual({ kind: 'choice', words });
  });

  it('holds lists with the order of their parts, and settings without a category', () => {
    expect(setting('page.margin')?.accepts).toEqual([
      { kind: 'measurement' },
      { kind: 'list', of: { kind: 'measurement' }, parts: ['top', 'right', 'bottom', 'left'] },
    ]);
    expect(setting('quotes')?.accepts[0].kind).toBe('list');
    expect(setting('title-page')?.accepts).toEqual([{ kind: 'flag' }]);
    expect(setting('header.recto.left.content')?.default).toBe("'{page-number}'");
  });
});
