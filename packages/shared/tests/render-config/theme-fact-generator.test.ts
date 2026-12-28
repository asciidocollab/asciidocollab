/**
 * @file What `generate-theme-facts.mjs` derives, and what it does when the gems it derives from are not
 * all there.
 *
 * It runs from the `prebuild` hook on every machine — including every one with no wasm build, where the
 * gem tree is absent by design — so it has to survive that.
 *
 * The script is exercised as a PROCESS, in a throwaway tree laid out the way it expects, because its
 * whole subject is the file system it finds and the exit code it leaves behind. It locates everything
 * from its own path (`import.meta.url`), so a copy under a fabricated repository root reads and writes
 * entirely inside that root; `node_modules` is linked in so its one import still resolves, and the
 * real gem tree is linked in where a test needs the generation to be able to succeed.
 */
import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** The real script, and the real `node_modules` its `yaml` import resolves through. */
const PACKAGE_ROOT = path.join(__dirname, '..', '..');
const SCRIPT = path.join(PACKAGE_ROOT, 'scripts/generate-theme-facts.mjs');
/** Where the script looks for the gems, relative to the repository root it infers. */
const GEM_PATH = 'packages/asciidoc-pdf/ruby/.wasm-build/vendor/bundle/ruby/3.3.0/gems';
/** The gem tree of this working copy, present only where the wasm engine has been built. */
const REAL_GEMS = path.join(PACKAGE_ROOT, '..', '..', GEM_PATH);

/**
 * A fabricated repository root holding a copy of the script and nothing else.
 *
 * @param gems - `real` links this working copy's gem tree in where it has one, so the generation can
 *   actually run; `none` leaves an empty gem directory, the state of every fresh clone.
 * @returns The root.
 */
function fabricateRepository(gems: 'none' | 'real'): string {
  const base = mkdtempSync(path.join(tmpdir(), 'theme-facts-'));
  mkdirSync(path.join(base, 'packages/shared/scripts'), { recursive: true });
  mkdirSync(path.join(base, 'packages/shared/src/render-config'), { recursive: true });
  mkdirSync(path.join(base, 'packages/shared/src/print-appearance'), { recursive: true });
  symlinkSync(path.join(PACKAGE_ROOT, 'node_modules'), path.join(base, 'packages/shared/node_modules'));
  copyFileSync(SCRIPT, path.join(base, 'packages/shared/scripts/generate-theme-facts.mjs'));
  cpSync(path.join(PACKAGE_ROOT, 'scripts/theme-facts'), path.join(base, 'packages/shared/scripts/theme-facts'), { recursive: true });
  if (gems === 'real' && existsSync(REAL_GEMS)) {
    mkdirSync(path.dirname(path.join(base, GEM_PATH)), { recursive: true });
    symlinkSync(REAL_GEMS, path.join(base, GEM_PATH));
  } else {
    mkdirSync(path.join(base, GEM_PATH), { recursive: true });
  }
  return base;
}

/** Run the copied script in `base` with `flags`, capturing everything it says and leaves behind. */
function run(base: string, flags: readonly string[]) {
  const result = spawnSync(
    process.execPath,
    [path.join(base, 'packages/shared/scripts/generate-theme-facts.mjs'), ...flags],
    { encoding: 'utf8' },
  );
  const written = [
    ...readdirSync(path.join(base, 'packages/shared/src/render-config')),
    ...readdirSync(path.join(base, 'packages/shared/src/print-appearance')),
  ];
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, written };
}

/**
 * Take the fabricated tree down, LINKS first.
 *
 * `rmSync` unlinks a symbolic link rather than descending through it, so the recursive delete is
 * already safe — but the two links here point at this working copy's `node_modules` and at its
 * vendored gem tree, and "already safe" is the wrong thing to rest that on. Removing them explicitly
 * means the recursive delete is only ever handed directories this file created.
 */
function demolish(base: string): void {
  for (const link of [
    path.join(base, 'packages/shared/node_modules'),
    path.join(base, GEM_PATH),
  ]) {
    try {
      if (lstatSync(link).isSymbolicLink()) unlinkSync(link);
    } catch {
      // Not a link, or already gone: the recursive delete below covers both.
    }
  }
  rmSync(base, { recursive: true, force: true });
}

describe('the theme fact generator’s command line', () => {
  const roots: string[] = [];

  afterEach(() => {
    for (const root of roots.splice(0)) demolish(root);
  });

  /** A fabricated root that is cleaned up when the test ends. */
  function repository(gems: 'none' | 'real'): string {
    const base = fabricateRepository(gems);
    roots.push(base);
    return base;
  }

  it('is not runnable at all if the working tree is not the one this test assumes', () => {
    // Every test below passes if the copy never starts. This one says it does: the same copy, in the
    // same layout, refuses an empty tree loudly when it is NOT told the gems are optional — so a clean
    // exit anywhere below is a decision the script made and not a file it failed to find.
    const result = run(repository('none'), []);
    expect(result.status).not.toBe(0);
    expect(result.written).toEqual([]);
  });

  it.each([
    ['a gem directory that exists and is empty', [] as readonly string[]],
    ['a tree holding the asciidoctor-pdf gem and no pdf-core', ['asciidoctor-pdf-2.3.24/data/themes']],
    [
      'a tree holding both gems and none of the sources they are read from',
      ['asciidoctor-pdf-2.3.24/data/themes', 'pdf-core-0.10.0/lib'],
    ],
  ])('keeps the committed catalogue for %s', (_label, directories) => {
    // `--if-available` guarded the existence of the gem ROOT and nothing else; everything below it was
    // discovered by reading. An interrupted or half-restored wasm build leaves exactly these trees —
    // the state the flag exists for — and each threw out of the generation: the first with "Expected
    // exactly one vendored asciidoctor-pdf gem, found 0", the second with a raw ENOENT for
    // `page_geometry.rb`, the third with one for `theme_loader.rb`. Any of them fails the `prebuild`
    // hook, so NOTHING in the workspace builds, from a directory the build is meant not to depend on.
    // The second and third became reachable only when the generation grew a second gem and a third
    // source file to read; naming every input it reads is what stops the next one repeating this.
    const base = repository('none');
    for (const directory of directories) mkdirSync(path.join(base, GEM_PATH, directory), { recursive: true });

    const result = run(base, ['--if-available']);
    expect({ status: result.status, written: result.written }).toEqual({ status: 0, written: [] });
    expect(result.stdout).toMatch(/keeping the committed theme facts/);
  });

  it('still fails loudly when asked to CHECK against a tree that is not whole', () => {
    // The other half, and the reason the skip is not "swallow whatever goes wrong": a check that
    // skipped when the gems are absent would be a check that never fails, which is the defect
    // `--check` exists to end. Both flags on one line, because a caller that forwards `--if-available`
    // onto `check:theme-facts` is the way that would happen by accident.
    const result = run(repository('none'), ['--check', '--if-available']);
    expect(result.status).not.toBe(0);
    expect(result.written).toEqual([]);
  });

  it.each([['--check=true'], ['--check=false'], ['--if-available=1'], ['--generate']])(
    'refuses %s rather than reading it as no argument at all',
    (argument) => {
      // Both flags were looked for with `argv.includes`, which asks whether an exact string is present
      // and says nothing about the rest of the line. `--check=true` is not `--check`, and not any other
      // known flag either, so it fell through to the branch that WRITES — the one mode a caller who
      // typed `--check` was asking the script not to enter — and exited 0, reporting success for a
      // check that never ran. Against this working copy's own gems that is exactly what it did:
      // `--check=true` printed "Generated:" and wrote all four modules.
      //
      // Which is why the gems are linked in here: `written` is the assertion that carries the defect,
      // and it can only carry it where the generation would otherwise have succeeded. Where they are
      // absent the same run is still refused, one branch earlier.
      const result = run(repository('real'), [argument]);
      expect({ status: result.status, written: result.written }).toEqual({ status: 1, written: [] });
      expect(result.stderr).toContain(argument);
    },
  );
});

/** The parts of the converter that the derivation insists on, and nothing else. */
const CONVERTER = [
  'theme_font category do',
  'theme_font %(#{category}_cite) do',
  '%(admonition_label_#{type})] do',
  'hlevel_category = %(#{category}_h#{opts[:level]})',
  'theme_font periphery do',
  'theme_font %(#{periphery}_#{side}_#{position}) do',
  ...['align', 'text_align', 'background_color', 'margin_inside', 'margin_outside'].map((name) => `%(#{category_caption}_${name})`),
  ...['background_color', 'border_color', 'border_radius', 'border_style', 'border_width'].map((name) => `%(#{category}_${name})`),
].join('\n');

/** The inputs of a derivation, with only what a test is about. */
interface Inputs {
  readonly converter?: string;
  readonly documented?: readonly Record<string, unknown>[];
  readonly deprecated?: readonly (readonly [string, string])[];
  readonly corrections?: readonly Record<string, unknown>[];
  readonly themeValues?: Readonly<Record<string, string>>;
  readonly themeKeys?: readonly string[];
}

/** Derives the facts in a process of its own, because the script is a module that Jest does not load. */
function derive({ converter = '', documented = [], deprecated = [], corrections = [], themeValues = {}, themeKeys = [] }: Inputs) {
  const program = `
    import { deriveFacts } from ${JSON.stringify(path.join(PACKAGE_ROOT, 'scripts/theme-facts/derive-facts.mjs'))};
    const inputs = JSON.parse(process.argv[1]);
    const facts = deriveFacts({ ...inputs, themeValues: new Map(Object.entries(inputs.themeValues)) });
    console.log(JSON.stringify(Object.fromEntries(facts.map((fact) => [fact.key, fact]))));`;
  const inputs = {
    documentation: { settings: documented },
    converter: `${CONVERTER}\n${converter}`,
    themeValues,
    themeKeys,
    deprecated,
    pageSizes: ['A4'],
    corrections,
  };
  const { stdout, stderr } = spawnSync(process.execPath, ['--input-type=module', '--eval', program, JSON.stringify(inputs)], { encoding: 'utf8' });
  const facts: Record<string, Record<string, unknown>> = stdout === '' ? {} : JSON.parse(stdout);
  return { facts, error: /Error: (.*)/.exec(stderr)?.[1] };
}

const color = (key: string, extra: Record<string, unknown> = {}) => ({ key, accepts: [{ kind: 'color' }], page: 'x.adoc', ...extra });

describe('deriving the facts', () => {
  it('takes what a setting accepts from the documentation', () => {
    const { facts } = derive({
      documented: [
        { key: 'image.width', accepts: [{ kind: 'measurement' }], page: 'image.adoc', anchor: 'width' },
        { key: 'page.margin', accepts: [{ kind: 'list', of: { kind: 'measurement' } }, { kind: 'measurement' }], page: 'page.adoc' },
      ],
    });
    const units = ['pt', 'in', 'cm', 'mm', 'px', 'pc'];
    expect(facts['image.width']).toEqual({
      key: 'image.width',
      forms: [{ kind: 'length', units }],
      documentation: { page: 'image.adoc', anchor: 'width' },
      source: 'documentation',
    });
    // One value for all sides is how the list may be written, not a second kind of value.
    expect(facts['page.margin'].forms).toEqual([{ kind: 'sides', of: { kind: 'length', units }, order: ['top', 'right', 'bottom', 'left'] }]);
  });

  it('refuses a kind of value it does not know', () => {
    const { error } = derive({ documented: [{ key: 'a.b', accepts: [{ kind: 'sound' }], page: 'x.adoc' }] });
    expect(error).toContain('a kind of value this script does not know: sound (a.b)');
  });

  it('adds what the converter reads and the documentation leaves out', () => {
    const { facts } = derive({ documented: [color('table.border-color')], converter: 'x = @theme.table_glow_color' });
    expect(facts['table.glow-color']).toEqual({ key: 'table.glow-color', forms: [{ kind: 'unknown' }], source: 'renderer' });
  });

  it('refuses a converter that composes its names in another way', () => {
    for (const converter of ['theme_font :marginalia do', 'compute_autofit_font_size chunks, :marginalia']) {
      expect(derive({ converter }).error).toContain('a category this script does not know: marginalia');
    }
  });

  it('knows the smallest size that code may shrink to, which no text of the renderer names whole', () => {
    const { facts } = derive({
      documented: [{ key: 'base.font-size-min', accepts: [{ kind: 'font-size' }], page: 'base.adoc' }],
      converter: 'compute_autofit_font_size chunks, :code',
    });
    expect(facts['code.font-size-min']).toMatchObject({ fallsBackTo: ['base.font-size-min'], source: 'renderer' });
    expect(facts['base.font-size-min'].fallsBackTo).toBeUndefined();
  });

  it('states the older names and the value of the default theme', () => {
    const { facts } = derive({
      documented: [color('table.border-color')],
      deprecated: [['table_line_color', 'table_border_color']],
      themeValues: { 'table.border-color': 'DDDDDD' },
    });
    expect(facts['table.border-color']).toMatchObject({ sameAs: ['table.line-color'], defaultValue: 'DDDDDD' });
    expect(facts['table.line-color']).toBeUndefined();
  });

  it('follows the documentation, then the more general setting', () => {
    const { facts } = derive({
      documented: [
        color('caption.font-color'),
        color('link.font-color'),
        color('link.border-color', { default: '$link-font-color' }),
        color('caption.background-color'),
        color('image.caption.background-color'),
      ],
    });
    expect(facts['link.border-color'].fallsBackTo).toEqual(['link.font-color']);
    expect(facts['image.caption.background-color'].fallsBackTo).toEqual(['caption.background-color']);
  });

  it('puts what the converter reads before what the documentation names', () => {
    const align = { accepts: [{ kind: 'color' }], page: 'x.adoc' };
    const { facts } = derive({
      documented: [color('svg.a-color'), color('svg.b-color'), color('svg.c-color', { default: '$svg-b-color' }), { key: 'base.text-align', ...align }, { key: 'toc.text-align', ...align }],
      converter: 'x = @theme.svg_c_color || @theme.svg_a_color || @theme.svg_b_color; y = (@theme.toc_text_align || @base_text_align).to_sym',
    });
    expect(facts['svg.c-color'].fallsBackTo).toEqual(['svg.a-color', 'svg.b-color']);
    expect(facts['toc.text-align'].fallsBackTo).toEqual(['base.text-align']);
  });

  it('does not call a setting that nothing reads a replacement', () => {
    const { facts } = derive({
      documented: [color('base.line-color'), color('table.rule-color', { default: '$base-line-color' })],
      corrections: [{ settings: ['base.line-color'], reason: 'Nothing reads it.', effect: 'none' }],
    });
    expect(facts['table.rule-color'].fallsBackTo).toBeUndefined();
  });

  it('lets a correction win, for every setting its pattern names', () => {
    const { facts } = derive({
      documented: [color('a.x-color'), color('b.x-color'), color('b.y')],
      corrections: [
        { settings: ['*.x-color'], reason: 'Stops the export.', forms: [{ kind: 'colour', transparent: false }] },
        { settings: ['a.x-color'], reason: 'Skipped.', onInvalid: { outcome: 'ignored' } },
        { settings: ['b.y'], reason: 'Nothing reads it.', removed: true },
      ],
    });
    expect(facts['a.x-color']).toMatchObject({ forms: [{ kind: 'colour', transparent: false }], onInvalid: { outcome: 'ignored' }, source: 'correction' });
    expect(facts['b.x-color'].source).toBe('correction');
    expect(facts['b.y']).toBeUndefined();
  });

  it.each([
    ['without a reason', { settings: ['a.b'] }, 'has no reason'],
    ['of a setting that does not exist', { settings: ['a.c'], reason: 'x' }, 'does not exist: a.c'],
    ['that points to a setting that does not exist', { settings: ['a.b'], reason: 'x', fallsBackTo: ['a.c'] }, 'a.b refers to a setting that does not exist: a.c'],
  ])('refuses a correction %s', (_label, correction, message) => {
    expect(derive({ documented: [color('a.b')], corrections: [correction] }).error).toContain(message);
  });
});
