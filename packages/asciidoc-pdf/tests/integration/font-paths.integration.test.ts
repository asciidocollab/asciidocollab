/**
 * @file Holds that the renderer finds a project's font under the path a theme names it by.
 *
 * A path is read from the folder of the theme, by the app and by Asciidoctor-PDF on its own. Run with the
 * built wasm engine, through jest.engine.config.cjs.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** A font of the repository. The build folder of the engine has more, but only where the engine was built. */
const FONT = path.join(__dirname, '..', '..', '..', '..', 'apps', 'web', 'e2e', 'pdf-parity', 'fixtures', 'theme-parents', 'source', 'fonts', 'mplus1mn-regular-subset.ttf');

const themeWith = (font: string) => `extends: default
font:
  catalog:
    merge: true
    Brand: ${font}
base:
  font-family: Brand
`;

/** The renderer splits its list of folders at two of these signs, and `%2C` could be taken for one of them. */
const ODD_FOLDER = 'Brand, 2025; 5%2C';

const CASES = [
  { id: 'none', themePath: 'house-theme.yml', theme: 'extends: default\n' },
  { id: 'below the theme', themePath: 'house-theme.yml', theme: themeWith('fonts/Brand.ttf') },
  { id: 'below the theme, with a dot', themePath: 'house-theme.yml', theme: themeWith('./fonts/Brand.ttf') },
  { id: 'in another folder', themePath: 'branding/house-theme.yml', theme: themeWith('../fonts/Brand.ttf') },
  { id: 'with spaces in its name', themePath: 'house-theme.yml', theme: themeWith("'my fonts/Brand Sans.ttf'") },
  { id: 'with one file for every style', themePath: 'house-theme.yml', theme: themeWith('\n      normal: fonts/Brand.ttf\n      bold: fonts/Brand.ttf\n      italic: fonts/Brand.ttf\n      bold_italic: fonts/Brand.ttf') },
  { id: 'with a variable in its path', themePath: 'house-theme.yml', theme: `dir: fonts\n${themeWith('$dir/Brand.ttf')}` },
  // The decoded file is there in the place of the WOFF2 one.
  { id: 'as a WOFF2 file', themePath: 'house-theme.yml', theme: themeWith('woff2/Brand-Bold.woff2') },
  { id: 'as a WOFF2 file by its name alone', themePath: 'house-theme.yml', theme: themeWith('Brand-Bold.woff2') },
  { id: 'as a WOFF2 file whose name is put together from variables', themePath: 'house-theme.yml', theme: `dir: woff2\ntail: -Bold.woff2 # was old.woff2\n${themeWith('$dir/Brand$tail')}` },
  { id: 'with an escape for a space', themePath: 'house-theme.yml', theme: themeWith('my%20fonts/Brand%20Sans.ttf') },
  { id: 'below a theme in a folder with a comma, a semicolon and a percent sign', themePath: `${ODD_FOLDER}/house-theme.yml`, theme: themeWith('fonts/Brand.ttf') },
  { id: 'in such a folder, by its name alone', themePath: `${ODD_FOLDER}/house-theme.yml`, theme: themeWith('Only here.ttf') },
  { id: 'that comes with the renderer', themePath: 'house-theme.yml', theme: themeWith('GEM_FONTS_DIR/notosans-regular-subset.ttf') },
  { id: 'that every PDF reader has', themePath: 'house-theme.yml', theme: 'extends: default\nbase:\n  font-family: Times-Roman\n' },
  { id: 'by its name alone', themePath: 'house-theme.yml', theme: themeWith('Brand.ttf') },
];

let rendered: Readonly<Record<string, { readonly digest?: string; readonly error?: string }>> = {};

beforeAll(() => {
  const folder = mkdtempSync(path.join(tmpdir(), 'font-paths-'));
  try {
    const [input, output] = [path.join(folder, 'in.json'), path.join(folder, 'out.json')];
    const bytes = readFileSync(FONT, 'base64');
    writeFileSync(input, JSON.stringify({ files: { 'book.adoc': 'Text with *bold* text.\n' }, fonts: { 'fonts/Brand.ttf': bytes, 'my fonts/Brand Sans.ttf': bytes, 'woff2/Brand-Bold.ttf': bytes, [`${ODD_FOLDER}/fonts/Brand.ttf`]: bytes, [`${ODD_FOLDER}/fonts/Only here.ttf`]: bytes }, cases: CASES.map((entry) => ({ ...entry, document: 'book.adoc' })) }));
    const { status, stderr } = spawnSync(process.execPath, [path.join(__dirname, 'render-themes.mjs'), input, output], { encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'], timeout: 5 * 60 * 1000 });
    if (status !== 0) throw new Error(`Nothing was rendered: ${stderr.slice(-2000)}`);
    rendered = JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    rmSync(folder, { recursive: true });
  }
}, 5 * 60 * 1000);

const NOT_FOUND = 'with an escape for a space';

it.each(CASES.slice(1).flatMap(({ id }) => (id === NOT_FOUND ? [] : [id])))('a font %s is used', (id) => {
  expect(rendered[id].error).toBeUndefined();
  expect(rendered[id].digest).toBeDefined();
  expect(rendered[id].digest).not.toBe(rendered.none.digest);
});

it('a font named with an escape is not found, as the name is read as it is written', () => {
  expect(rendered[NOT_FOUND].error).toBeDefined();
  expect(rendered[NOT_FOUND].digest).toBeUndefined();
});
