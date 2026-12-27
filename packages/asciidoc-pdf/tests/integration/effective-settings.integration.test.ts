/**
 * @file Holds the values the theme editor shows against those the renderer loads.
 *
 * The editor works them out itself, since the engine is too slow to ask on every key. This loads every
 * theme file of the repository, and chains made to follow every rule for extending a theme, with the
 * renderer that ships, and compares each setting.
 *
 * Run with the built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { globSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { BUNDLED_THEMES, effectiveSettings, loadThemeChain, readThemeSource } from '@asciidocollab/shared/theme';
import type { EffectiveSetting } from '@asciidocollab/shared/theme';

const REPOSITORY = path.join(__dirname, '..', '..', '..', '..');
const TIMEOUT = 5 * 60 * 1000;

/** A theme with the other files of its project. */
interface ThemeCase {
  readonly name: string;
  readonly files: Readonly<Record<string, string>>;
  readonly theme: string;
}

const THEME_FILES = globSync('{apps,packages,site}/**/*-theme.{yml,yaml}', { cwd: REPOSITORY, exclude: (name) => /node_modules|vendor|\.wasm-build|dist/.test(String(name)) });

/** The theme files of the folders beside a theme, which it can be based on. */
function filesBeside(name: string): Readonly<Record<string, string>> {
  const folder = path.join(REPOSITORY, path.dirname(name));
  return Object.fromEntries(globSync('*/*-theme.yml', { cwd: folder }).map((file) => [file, readFileSync(path.join(folder, file), 'utf8')]));
}

const REPOSITORY_CASES: readonly ThemeCase[] = THEME_FILES.map((name) => ({
  name,
  files: { ...filesBeside(name), 'my-theme.yml': readFileSync(path.join(REPOSITORY, name), 'utf8') },
  theme: 'my-theme.yml',
}));

const BUNDLED_CASES: readonly ThemeCase[] = [...BUNDLED_THEMES.keys()].map((name) => ({ name: `extends: ${name}`, files: { 'my-theme.yml': `extends: ${name}\nbase:\n  font-size: 9\n` }, theme: 'my-theme.yml' }));

/** Parents that each set something of their own and something that the others set too. */
const PARENTS = {
  'a.yml': 'base:\n  font-size: 8\n  font-color: 111111\nheading:\n  h1-font-size: $base-font-size * 2\npage:\n  size: A5\n',
  'house-theme.yml': 'extends: default\nbase:\n  font-size: 9\n  font-color: 222222\nadmonition:\n  icon:\n    tip: {size: 7, stroke-color: "333333"}\nrole:\n  my-role: {font-size: 7}\n',
  'sub/b.yml': 'extends: [./c.yml, a.yml]\nbase:\n  font-color: "#444"\n',
  'sub/c.yml': 'link:\n  font-color: [255, 0, 0]\ncodespan:\n  font-family: Courier\n',
  'circle.yml': 'extends: ./my-theme.yml\nbase:\n  font-size: 13\n',
};

const chain = (name: string, text: string, files: Readonly<Record<string, string>> = {}): ThemeCase => ({ name, files: { ...PARENTS, ...files, 'my-theme.yml': text }, theme: 'my-theme.yml' });

const OWN = 'base:\n  font-size-large: $base-font-size + 3\nlink:\n  font-style: bold\n';

const CHAINS: readonly ThemeCase[] = [
  chain('nothing', OWN),
  chain('an empty theme', ''),
  chain('a path', `extends: ./a.yml\n${OWN}`),
  chain('a path without a dot', `extends: a.yml\n${OWN}`),
  chain('a name', `extends: house\n${OWN}`),
  chain('a parent in another folder with parents of its own', `extends: ./sub/b.yml\n${OWN}`),
  chain('a list', `extends: [default, ./a.yml, house]\n${OWN}`),
  chain('a list the other way round', `extends: [house, ./a.yml, default]\n${OWN}`),
  chain('a parent that comes again', `extends: [./a.yml, house, ./a.yml]\n${OWN}`),
  chain('a parent that comes again as important', `extends: [./a.yml, house, ./a.yml !important]\n${OWN}`),
  chain('a bundled theme again as important', `extends: [default, ./a.yml, default !important]\n${OWN}`),
  chain('the base theme over another', `extends: [./a.yml, base]\n${OWN}`),
  chain('a circle', `extends: ./circle.yml\n${OWN}`),
  chain('a changed parent', `extends: ./a.yml\n${OWN}`, { 'a.yml': 'base:\n  font-size: 20\n' }),
  chain('an icon of which a parent has more', 'extends: house\nadmonition:\n  icon:\n    tip: {size: 5}\n'),
  chain('an icon that is emptied', 'extends: house\nadmonition_icon_tip: {}\n'),
  chain('an icon that is an empty list', 'extends: house\nadmonition_icon_tip: []\n'),
  chain('an icon without a value', 'extends: house\nadmonition_icon_tip: ~\n'),
  chain('an icon in two places', 'admonition:\n  icon:\n    tip: {size: 5, stroke-color: FF0000}\nadmonition_icon_tip:\n  size: 6\n'),
  chain('emptied settings', 'extends: default\nbase:\n  border-color: ~\nheading:\n  font-family: ~\ncode:\n  font-family: ~\ntable:\n  border-color: ~\nlist:\n  indent: false\n'),
  chain('old names', 'extends: default\nbase:\n  align: left\nblockquote:\n  font-size: 9\nliteral:\n  font-color: AA0000\nrole:\n  x: {align: center}\n'),
  chain('a font list without fonts', 'extends: default\nfont:\n  catalog: {}\n'),
  chain('a font list without a value', 'extends: default\nfont:\n  catalog:\n'),
  chain('a flat font list without a value', 'extends: default\nfont_catalog: ~\n'),
  chain('a font list that adds nothing', 'extends: default\nfont:\n  catalog:\n    merge: true\n'),
  chain('a value from before another one of the same setting', 'extends: default\nheading:\n  font-color: $base_font_color\nbase:\n  font-color: transparent\n'),
  chain('repeated blocks', 'base:\n  font-size: 9\nheading:\n  font-size: 1\nbase:\n  font-color: 112233\n'),
  chain('merges and aliases', 'x: &x {font-size: 9, font-style: bold}\nbase:\n  <<: *x\n  font-size: 8\nheading: *x\n'),
  chain('every way to write a colour', 'base:\n  font-color: f00\nlink:\n  font-color: [0, 128, 255]\nheading:\n  font-color: "#ABC"\ncode:\n  font-color: 000000\nsidebar:\n  background-color: transparent\ntable:\n  border-color: [1, 2]\n'),
  chain('lengths and arithmetic', 'v: 10\nbase:\n  font-size: 1cm\n  line-height: 1.5\nheading:\n  h1-font-size: round($base-font-size * 1.3)\n  h2-font-size: $v ^ 2 / 3\n  h3-font-size: 0.5in\npage:\n  margin: [1in, 2cm, $v, 10mm]\n'),
];

const CASES = [...REPOSITORY_CASES, ...BUNDLED_CASES, ...CHAINS];

/** What the renderer loaded for each case, in the same order. */
let loaded: readonly Readonly<Record<string, unknown>>[] = [];

beforeAll(() => {
  const folder = mkdtempSync(path.join(tmpdir(), 'load-themes-'));
  try {
    const [input, output] = [path.join(folder, 'in.json'), path.join(folder, 'out.json')];
    writeFileSync(input, JSON.stringify(CASES));
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, 'load-themes.mjs'), input, output], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT });
    if (status !== 0) throw new Error(`The themes were not loaded: ${stderr.slice(-2000)}`);
    loaded = JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    rmSync(folder, { recursive: true });
  }
}, TIMEOUT);

const resolvePath = (from: string, target: string): string => path.posix.join(path.posix.dirname(from), target);

/** The settings the editor would show, reading the files as the web app does. */
function settingsOf({ files, theme }: ThemeCase): ReadonlyMap<string, EffectiveSetting> {
  const text = files[theme];
  return effectiveSettings({ source: readThemeSource(text), chain: loadThemeChain({ path: theme, text, resolvePath, readTheme: (name) => files[name] }) });
}

/** Numbers without the last digits, in which two ways to calculate may differ. */
const rounded = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null, (_key, part: unknown) => (typeof part === 'number' ? Number(part.toPrecision(12)) : part)));

/** The renderer writes the quotation marks as references, and the editor shows the characters. */
const withCharacters = (value: unknown): unknown =>
  Array.isArray(value) ? value.map((part: unknown) => (typeof part === 'string' ? part.replace(/^&#(\d+);$/, (_reference, code: string) => String.fromCodePoint(Number(code))) : part)) : value;

/** What the renderer has under the name of a setting. It keeps the properties of an icon together. */
function loadedValue(table: Readonly<Record<string, unknown>>, key: string): unknown {
  const flat = key.replaceAll(/[.-]/g, '_');
  const icon = /^admonition\.icon\.(.+)\.([a-z-]+)$/.exec(key);
  if (icon) {
    const properties = new Map(Object.entries(table[`admonition_icon_${icon[1].replaceAll('-', '_')}`] ?? {}));
    return properties.get(icon[2].replaceAll('-', '_'));
  }
  // A role keeps its name as written.
  const role = /^role\.(.+)\.([a-z-]+)$/.exec(key);
  if (role) return table[`role_${role[1]}_${role[2].replaceAll('-', '_')}`];
  if (flat === 'font_catalog') return Object.keys(table[flat] ?? {});
  return withCharacters(table[flat]);
}

/** Each setting that differs, with what the editor and the renderer have. */
function differences(theme: ThemeCase, table: Readonly<Record<string, unknown>>): readonly unknown[] {
  return [...settingsOf(theme)].flatMap(([key, { value, origin }]) => {
    // The loader takes `extends` out.
    if (key === 'extends') return [];
    const follows = origin !== undefined && 'follows' in origin;
    const actual = loadedValue(table, key);
    // Following a more general setting is the converter's work, so the table has nothing or the same.
    if (follows && (actual === undefined || actual === null || actual === false)) return [];
    // No list of fonts and an empty one are the same.
    const expected = key === 'font.catalog' ? (value ?? []) : value;
    return JSON.stringify(rounded(expected)) === JSON.stringify(rounded(actual)) ? [] : [{ key, editor: value, renderer: actual }];
  });
}

it('has every theme file of the repository', () => {
  expect(THEME_FILES.length).toBeGreaterThan(20);
});

it.each(CASES.map((theme, index) => [theme.name, theme, index] as const))('agrees with the renderer about %s', (_name, theme, index) => {
  expect(loaded[index]).not.toHaveProperty('error');
  expect(differences(theme, loaded[index])).toEqual([]);
});
