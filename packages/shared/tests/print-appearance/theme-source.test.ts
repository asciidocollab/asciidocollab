import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { parseThemeDocument } from '../../src/print-appearance/parse-theme';
import { readThemeSource, type ThemeBlock, type ThemeDefinition } from '../../src/print-appearance/theme-source';
import { BUNDLED_THEMES } from '../../src/render-config/bundled-themes.generated';

const REPOSITORY = path.join(__dirname, '../../../..');
const SKIPPED = new Set(['node_modules', 'dist', '.next', '.git', '.wasm-build', '.local', 'coverage', 'test-results']);

/** Every theme file of the repository. */
function themeFiles(folder = REPOSITORY): readonly string[] {
  return readdirSync(folder).flatMap((name) => {
    const full = path.join(folder, name);
    if (SKIPPED.has(name)) return [];
    if (name.endsWith('.yml')) return name.endsWith('theme.yml') ? [full] : [];
    return !name.includes('.') && statSync(full, { throwIfNoEntry: false })?.isDirectory() ? themeFiles(full) : [];
  });
}

const THEMES: readonly (readonly [string, string])[] = [
  ...BUNDLED_THEMES,
  ...themeFiles().map((file) => [path.relative(REPOSITORY, file), readFileSync(file, 'utf8')] as const),
];

const one = (text: string, key: string): ThemeDefinition | undefined => readThemeSource(text).definitions.find((definition) => definition.key === key);
const used = ({ replacedBy }: ThemeDefinition | ThemeBlock): boolean => replacedBy === undefined;

/** What the definitions that count say, without those that are no settings of the cascade. */
function counted(text: string): readonly (readonly [string, unknown])[] {
  return readThemeSource(text).definitions.filter((definition) => used(definition) && !/^(?:extends$|font_)/.test(definition.key)).map(({ key, value }) => [key, value]);
}

/** The last value the parser has for each setting, which is the one the renderer keeps. */
function parsed(text: string): ReadonlyMap<string, unknown> {
  const result = parseThemeDocument(text);
  if (!result.ok) throw new Error(result.failure.message);
  return new Map(result.theme.entries.map(({ key, value }) => [key, value]));
}

describe('where a theme writes its settings', () => {
  it('finds the theme files of the repository', () => {
    expect(THEMES.length).toBeGreaterThan(30);
  });

  it.each(THEMES)('reads the settings of %s as the renderer does', (_name, text) => {
    expect(readThemeSource(text).problem).toBeUndefined();
    expect(new Map(counted(text))).toEqual(parsed(text));
  });

  it.each(THEMES)('points at the text of every value in %s', (_name, text) => {
    const { definitions, blocks } = readThemeSource(text);
    for (const place of [...definitions, ...blocks]) {
      const name = text.slice(place.keyFrom, place.keyTo).replaceAll(/["']/g, '');
      // What an alias or a merge brings in is not written here: the place is that of the alias or merge.
      if (place.indirect) expect(['<<', ...place.path]).toContain(name);
      else expect(name).toBe(place.path.at(-1));
      expect(text.slice(0, place.keyFrom).split('\n')).toHaveLength(place.line);
    }
    for (const { valueFrom, valueTo, text: written } of definitions) expect(text.slice(valueFrom, valueTo)).toBe(written);
  });

  it.each([
    ['a colour without quotes', 'base:\n  font-color: 000123 # ink\n', '000123'],
    ['a colour with a hash', 'base:\n  font-color:   #428BCA\n', '#428BCA'],
    ['a colour in quotes', "base:\n  font-color: '428BCA'\n", "'428BCA'"],
    ['a colour after one that needed quotes', 'page:\n  background-color: 000000\nbase:\n  font-color:  111111   # x\n', '111111'],
    ['a colour in a file with Windows line ends', 'page:\r\n  background-color: 000000\r\nbase:\r\n  font-color: 111111\r\n', '111111'],
    ['a colour in a file with old Macintosh line ends', 'page:\r  layout: portrait\rbase:\r  font-color: 111111\r', '111111'],
    ['a colour between braces', 'base: {font-color: 1A2B3C, font-size: 10}\n', '1A2B3C'],
  ])('points into the text as it is written: %s', (_name, text, written) => {
    const found = one(text, 'base_font_color');
    expect(found?.text).toBe(written);
    expect(text.slice(found?.valueFrom, found?.valueTo)).toBe(written);
    expect(text.slice(found?.keyFrom, found?.keyTo)).toBe('font-color');
  });

  it('gives the spelling, the line and the value', () => {
    expect(one('# x\nbase_font-size: 10.5\n', 'base_font_size')).toMatchObject({ path: ['base_font-size'], line: 2, value: 10.5, indirect: false });
    expect(one('base:\n  font: \n    size: 9\n', 'base_font_size')).toMatchObject({ path: ['base', 'font', 'size'], line: 3 });
  });

  it('names a setting as the renderer does when it is spelled in an old way', () => {
    expect(one('blockquote:\n  font-size: 9\n', 'quote_font_size')).toMatchObject({ path: ['blockquote', 'font-size'] });
    expect(one('sidebar:\n  title:\n    align: center\n', 'sidebar_title_text_align')).toMatchObject({ path: ['sidebar', 'title', 'align'] });
  });

  it('keeps the hyphens in the name of a role', () => {
    expect(one('role:\n  my-role:\n    font-color: FF0000\n', 'role_my-role_font_color')?.path).toEqual(['role', 'my-role', 'font-color']);
  });

  it('gives every part of a list', () => {
    const text = 'page:\n  margin: [1in,  2cm , 3]\n';
    const parts = one(text, 'page_margin')?.parts ?? [];
    expect(parts.map((part) => part.text)).toEqual(['1in', '2cm', '3']);
    expect(parts.map(({ from, to }) => text.slice(from, to))).toEqual(['1in', '2cm', '3']);
  });

  it('gives a list that is written on lines of its own', () => {
    expect(one('page:\n  margin:\n  - 1\n  - 2\nbase: {}\n', 'page_margin')?.text).toBe('- 1\n  - 2');
  });

  it('gives a setting without a value, at the end of its colon', () => {
    const text = 'base:\n  font-size:\n  font-color: ~\n';
    expect(one(text, 'base_font_size')).toMatchObject({ value: null, text: '' });
    expect(text.slice(0, one(text, 'base_font_size')?.valueFrom).trimEnd()).toBe('base:\n  font-size:');
  });

  it('gives the properties of an admonition icon', () => {
    const { definitions } = readThemeSource('admonition:\n  icon:\n    tip: {name: fas-fire, stroke-color: FF0000}\n    note: ~\n');
    expect(definitions.map(({ key }) => key)).toEqual(['admonition_icon_tip_name', 'admonition_icon_tip_stroke_color', 'admonition_icon_note']);
  });

  it('gives the themes it is based on', () => {
    const { parents, definitions } = readThemeSource('extends: [default, ./x.yml]\n');
    expect(parents).toEqual(['default', './x.yml']);
    expect(definitions[0]).toMatchObject({ key: 'extends', text: '[default, ./x.yml]' });
  });

  it('gives the fonts, and whether those of the parent stay', () => {
    const { families, mergesFamilies, blocks } = readThemeSource('font:\n  catalog:\n    merge: true\n    Brand:\n      normal: brand.ttf\n');
    expect(families).toEqual([{ name: 'Brand', styles: { normal: 'brand.ttf' } }]);
    expect(mergesFamilies).toBe(true);
    expect(blocks.map(({ key }) => key)).toEqual(['font', 'font_catalog', 'font_catalog_Brand']);
  });

  it('ends a list and a block where the last thing in them ends', () => {
    const text = 'page:\n  margin:\n    - 1\n    - 2\n\n# next\nbase:\n  font-size: 9\n\n# end\n';
    const { blocks } = readThemeSource(text);
    expect(one(text, 'page_margin')?.text).toBe('- 1\n    - 2');
    expect(blocks.map(({ to }) => text.slice(0, to).split('\n').at(-1))).toEqual(['    - 2', '  font-size: 9']);
  });

  it('reads a name between braces without a colon as a setting without a value', () => {
    expect(one('base: {font-size}\n', 'base_font_size')).toMatchObject({ value: null, text: '' });
  });

  it('gives a map in an icon property as one value', () => {
    expect(one('admonition:\n  icon:\n    note:\n      size: {a: 1}\n', 'admonition_icon_note_size')).toMatchObject({ value: { a: 1 }, text: '{a: 1}' });
  });

  it('gives the blocks, with the column of what is in them', () => {
    const { blocks } = readThemeSource('base:\n    font-size: 9\nheading: {font-size: 1}\nprose: {}\n');
    expect(blocks.map(({ key, childColumn, flow }) => [key, childColumn, flow])).toEqual([
      ['base', 4, false],
      ['heading', 10, true],
      ['prose', undefined, true],
    ]);
  });
});

const replacements = (text: string) => readThemeSource(text).repeated.map(({ key, line, replacedBy }) => [key, line, replacedBy]);

describe('what a later line of a theme replaces', () => {
  it.each<[string, string, unknown]>([
    ['the same key again', 'base:\n  font-size: 1\n  font-size: 2\n', [['base_font_size', 2, 3]]],
    ['another spelling', 'base:\n  font-size: 1\nbase_font_size: 2\n', [['base_font_size', 2, 3]]],
    ['a whole block', 'base:\n  font-size: 1\n  font-color: AAAAAA\nbase:\n  font-size: 2\n', [['base_font_size', 2, 4], ['base_font_color', 3, 4], ['base', 1, 4]]],
    ['an old name', 'quote:\n  font-size: 1\nblockquote:\n  font-size: 2\n', [['quote_font_size', 2, 4]]],
    ['a merge', 'x: &x {font-size: 3}\nbase:\n  font-size: 1\n  <<: *x\n', [['base_font_size', 3, 4]]],
    ['nothing', 'base:\n  font-size: 1\nheading:\n  font-size: 2\n', []],
  ])('finds %s', (_name, text, expected) => {
    expect(replacements(text)).toEqual(expected);
    expect(new Map(counted(text))).toEqual(parsed(text));
  });

  it('keeps the place of the first block when another spelling stands between two', () => {
    // The renderer keeps the first place of a repeated block with the last content, so what follows it wins.
    const text = 'base:\n  font-size: 1\nbase_font-size: 2\nbase:\n  font-size: 3\n';
    expect(new Map(counted(text))).toEqual(parsed(text));
    expect(parsed(text).get('base_font_size')).toBe(2);
  });
});

describe('settings written once for several places', () => {
  it.each([
    ['an alias', 'x: &x 12\nbase:\n  font-size: *x\n', 'base_font_size', 3],
    ['an alias of a block', 'x: &x {font-size: 12}\nbase: *x\n', 'base_font_size', 2],
    ['a merge', 'x: &x {font-size: 12}\nbase:\n  <<: *x\n', 'base_font_size', 3],
    ['a list of merges', 'x: &x {font-size: 12}\ny: &y {font-size: 1}\nbase:\n  <<: [*x, *y]\n', 'base_font_size', 4],
    ['an anchor', 'base:\n  font-size: &x 12\n', 'base_font_size', 2],
    ['an anchor around it', 'base: &x\n  font-size: 12\n', 'base_font_size', 2],
    ['a tag', 'base:\n  font-size: !!int 12\n', 'base_font_size', 2],
  ])('says that %s cannot be changed by itself', (_name, text, key, line) => {
    expect(one(text, key)).toMatchObject({ indirect: true, line, value: 12 });
    expect(new Map(counted(text))).toEqual(parsed(text));
  });

  it.each([
    ['a list', 'x: [&a 20, 30]\ny: *a\n'],
    ['a list in a list', 'x: [[1, &a 20], 30]\ny: *a\n'],
    ['a list with a line for each', 'x:\n  - 20\n  - &a 30\ny: *a\n'],
  ])('says that %s cannot be changed by itself when another setting takes a value from it', (_name, text) => {
    expect(one(text, 'x')).toMatchObject({ indirect: true });
  });

  it('lets a list be changed that takes a value from elsewhere', () => {
    expect(one('y: &a 20\nx: [*a, !!int 30]\n', 'x')).toMatchObject({ indirect: false, value: [20, 30] });
  });

  it('lets a value be changed that is marked as a text, and points behind the mark', () => {
    const text = "x: !!str '2024'\ny: &y !!str '2024'\n";
    expect(one(text, 'x')).toMatchObject({ indirect: false, value: '2024', text: "'2024'" });
    expect(one(text, 'y')).toMatchObject({ indirect: true });
  });

  it('reads a merge with the block around it', () => {
    const text = 'a: &a\n  k: 1\n  y:\n    <<: *a\n    m: 2\n';
    expect(new Map(counted(text)).get('a_y_m')).toBe(2);
  });

  it('does not call it a repetition when a setting is written over a merged one', () => {
    const { repeated } = readThemeSource('x: &x {font-size: 12}\nbase:\n  <<: *x\n  font-size: 1\n');
    expect(repeated).toEqual([]);
  });

  it('says that a later block of the same icon drops everything the earlier one has', () => {
    const icons = 'admonition:\n  icon:\n    tip:\n      stroke-color: FF0000\n      size: 10\n    tip-top:\n      size: 5\n';
    expect(replacements(`${icons}admonition_icon_tip:\n  size: 20\n`)).toEqual([
      ['admonition_icon_tip_stroke_color', 4, 8],
      ['admonition_icon_tip_size', 5, 9],
      ['admonition_icon_tip', 3, 8],
    ]);
    const all = [
      ['admonition_icon_tip_stroke_color', 4, 8],
      ['admonition_icon_tip_size', 5, 8],
      ['admonition_icon_tip', 3, 8],
    ];
    // An empty one drops them as well, and one without a value does not.
    expect(replacements(`${icons}admonition_icon_tip: {}\n`)).toEqual(all);
    expect(replacements(`${icons}admonition_icon_tip: []\n`)).toEqual(all);
    expect(replacements(`${icons}admonition_icon_tip:\n`)).toEqual([]);
    expect(replacements('admonition_icon_tip: [size]\nadmonition:\n  icon_tip: {}\n')).toEqual([['admonition_icon_tip', 1, 3]]);
  });

  it('calls it a repetition when a merge replaces a setting above it', () => {
    const { repeated } = readThemeSource('x: &x {font-size: 12}\nbase:\n  font-size: 1\n  <<: *x\n');
    expect(repeated).toMatchObject([{ key: 'base_font_size', line: 3, replacedBy: 4 }]);
  });

  it.each(['a: &a\n  b: *a\n', 'a: &a\n  b:\n    c: *a\n', 'a: &a\n  <<: *a\n  k: 1\n'])('comes to an end with a block that contains itself: %j', (text) => {
    expect(readThemeSource(text).definitions.length).toBeLessThan(5);
  });

  it('keeps a merge of something that is no block out of the settings it changes', () => {
    expect(one('base:\n  <<: 42\n  font-size: 1\n', 'base_font_size')).toMatchObject({ value: 1 });
  });
});

describe('what a theme has that means nothing', () => {
  it('gives the names that are no settings, but not those that are', () => {
    const { unrecognised } = readThemeSource('page:\n  layuot: portrait\n  layout: portrait\nrole:\n  x:\n    font-color: FF0000\nbrand: AABBCC\n');
    expect(unrecognised.map(({ path: written }) => written.join('.'))).toEqual(['page.layuot', 'brand']);
    // The renderer tells capitals from small letters.
    expect(readThemeSource('Base:\n  font-color: B03A2E\nbase:\n  font_size: 9\nrole:\n  Warn:\n    font-size: 9\n').unrecognised.map(({ path: written }) => written.join('.'))).toEqual(['Base.font-color']);
  });
});

describe('a theme that cannot be read', () => {
  it.each([
    ['broken YAML', 'base:\n  font-size: [1\n', undefined],
    ['a tab', 'base:\n\tfont-size: 1\n', 2],
    ['a list', '- a\n', undefined],
    ['an icon without properties', 'base: {}\nadmonition:\n  icon:\n    tip: big\n', 4],
    ['a size for all icons', 'admonition:\n  icon:\n    tip-size: 3\n', 3],
    ['a parent that is no name', 'base: {}\nextends: 5\n', 2],
    ['a date', 'base:\n  x: 2020-01-01\n', 2],
    ['a number as a name', 'base:\n  a: 1\n  10: 1\n', 3],
  ])('says so for %s, with the line where it is known', (_name, text, line) => {
    const source = readThemeSource(text);
    expect(source.problem?.message).toMatch(/theme|YAML/i);
    if (line !== undefined) expect(source.problem?.line).toBe(line);
    expect(source.definitions).toEqual([]);
  });

  it('reads an empty theme', () => {
    const source = readThemeSource('');
    expect(source).toMatchObject({ definitions: [], blocks: [], parents: [] });
    expect(source.problem).toBeUndefined();
  });

  it('refuses a text over the size limit without reading it', () => {
    expect(readThemeSource('a'.repeat(600 * 1024)).problem?.message).toMatch(/larger/);
  });
});
