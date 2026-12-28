import { readFileSync } from 'node:fs';
import path from 'node:path';
import { BUILT_IN_FONTS, BUNDLED_THEMES, readThemeSource } from '@asciidocollab/shared/theme';
import { declareFont, distinctName, groupProjectFonts, hasFiles, identifyFont, missingFiles, NOTO_SANS, pathFromTheme, replacedStyles, STANDARD_TEXT_FONTS, type ProjectFontFamily, type ProjectFonts } from '@/lib/theme-editing/project-fonts';

const FIXTURES = path.join(__dirname, '../../../e2e/pdf-parity/print-fidelity/fixtures/project-font/source');
const WEB_FONTS = path.join(__dirname, '../../../../../packages/asciidoc-pdf/assets/base14-fonts');

const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(FIXTURES, `project-mono-${name}.ttf`)));
const webFont = (name: string): Uint8Array => new Uint8Array(readFileSync(path.join(WEB_FONTS, `${name}.woff2`)));

const REGULAR = fixture('regular');
const BOLD = fixture('bold');

/** The offset of a table's entry in the directory at the start of a font file. */
function entryOf(bytes: Uint8Array, tag: string): number {
  const at = Buffer.from(bytes).indexOf(tag, 12, 'latin1');
  if (at === -1) throw new Error(`no table ${tag}`);
  return at;
}

/** A font without one of its tables. */
function without(bytes: Uint8Array, tag: string): Uint8Array {
  const changed = new Uint8Array(bytes);
  changed.set(Buffer.from('xxxx'), entryOf(bytes, tag));
  return changed;
}

interface NameRecord {
  readonly platform: number;
  readonly language?: number;
  readonly id?: number;
  readonly text: Uint8Array;
}

const utf16 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'utf16le').swap16());

/** A font that has these names and no others. */
function named(bytes: Uint8Array, records: readonly NameRecord[]): Uint8Array {
  const storage = 6 + records.length * 12;
  const texts = Buffer.concat(records.map(({ text }) => text));
  const table = Buffer.alloc(storage + texts.length);
  table.writeUInt16BE(records.length, 2);
  table.writeUInt16BE(storage, 4);
  let offset = 0;
  for (const [index, { platform, language = 0, id = 1, text }] of records.entries()) {
    for (const [field, value] of [platform, 0, language, id, text.length, offset].entries()) table.writeUInt16BE(value, 6 + index * 12 + field * 2);
    offset += text.length;
  }
  texts.copy(table, storage);
  const changed = Buffer.concat([bytes, table]);
  const entry = entryOf(bytes, 'name');
  changed.writeUInt32BE(bytes.length, entry + 8);
  changed.writeUInt32BE(table.length, entry + 12);
  return new Uint8Array(changed);
}

interface TestFile {
  readonly path: string;
  readonly bytes: Uint8Array;
}

const group = (files: readonly TestFile[]): ProjectFonts => groupProjectFonts(files.map(({ path: name, bytes }) => ({ path: name, identity: identifyFont(name, bytes) })));

const calledBrand = (text: string): Uint8Array => named(REGULAR, [{ platform: 3, language: 0x04_09, text: utf16(text) }]);
const namesOf = (files: readonly TestFile[]): string[] => group(files).families.map(({ name }) => name);

const family = (files: ProjectFontFamily['files']): ProjectFontFamily => ({ name: 'Brand', files });

describe('the fonts of a project', () => {
  it('puts files together by what is in them, whatever they are called', () => {
    const { families, unusable } = group([
      { path: 'a.ttf', bytes: REGULAR },
      { path: 'b.ttf', bytes: BOLD },
      { path: 'c.ttf', bytes: fixture('italic') },
      { path: 'd.ttf', bytes: fixture('bold-italic') },
    ]);

    expect(families).toEqual([{ name: 'Liberation Mono', files: { normal: 'a.ttf', bold: 'b.ttf', italic: 'c.ttf', boldItalic: 'd.ttf' } }]);
    expect(unusable).toEqual([]);
  });

  it('reads the style from the older place in a font without the newer one', () => {
    const { families } = group([{ path: 'a.ttf', bytes: without(fixture('bold-italic'), 'OS/2') }]);
    expect(families[0].files).toEqual({ boldItalic: 'a.ttf' });
  });

  it('has a name for a font whose file is called by its style alone', () => {
    expect(group([{ path: 'fonts/Bold.woff2', bytes: webFont('courier-bold') }]).families).toEqual([{ name: distinctName('Project font', []), files: { bold: 'fonts/Bold.woff2' } }]);
  });

  it('goes by the name of the file when the list of names in it ends too early', () => {
    const cut = new Uint8Array(calledBrand('Brand'));
    // Room for the start of the list and half of its first name.
    new DataView(cut.buffer).setUint32(entryOf(cut, 'name') + 12, 10);
    expect(namesOf([{ path: 'House-Regular.ttf', bytes: cut }])).toEqual(['House']);
    new DataView(cut.buffer).setUint32(entryOf(cut, 'name') + 12, 6);
    expect(namesOf([{ path: 'House-Regular.ttf', bytes: cut }])).toEqual(['House']);
  });

  it('goes by the name of a file that says nothing itself', () => {
    const { families } = group([
      { path: 'fonts/BrandSans-Regular.ttf', bytes: without(REGULAR, 'name') },
      { path: 'fonts/BrandSans-Bold.woff2', bytes: webFont('courier-bold') },
      { path: 'fonts/brand_sans_italic.woff2', bytes: webFont('times-roman') },
      { path: 'fonts/Brand Sans Bold Oblique.woff2', bytes: webFont('helvetica-bold') },
    ]);

    expect(families).toEqual([
      {
        name: 'Brand Sans',
        files: {
          normal: 'fonts/BrandSans-Regular.ttf',
          bold: 'fonts/BrandSans-Bold.woff2',
          italic: 'fonts/brand_sans_italic.woff2',
          boldItalic: 'fonts/Brand Sans Bold Oblique.woff2',
        },
      },
    ]);
  });

  it('does not take the end of a word for a style', () => {
    expect(namesOf([{ path: 'Notebook.woff2', bytes: webFont('times-roman') }])).toEqual(['Notebook']);
  });

  it('prefers the file that needs no unpacking when a font is there twice', () => {
    const { families } = group([
      { path: 'a/Liberation-Mono.woff2', bytes: webFont('times-roman') },
      { path: 'b/mono.ttf', bytes: REGULAR },
    ]);
    expect(families).toEqual([{ name: 'Liberation Mono', files: { normal: 'b/mono.ttf' } }]);
  });

  it('keeps the copies of a font apart, with the folder or the file of each', () => {
    expect(
      group([
        { path: 'fonts/2025/Brand.ttf', bytes: REGULAR },
        { path: 'fonts/2023/Brand.ttf', bytes: REGULAR },
        { path: 'fonts/2023/Brand-Bold.ttf', bytes: BOLD },
        { path: 'fonts/2023/web/Brand.woff2', bytes: webFont('times-roman') },
        { path: 'a.ttf', bytes: REGULAR },
        { path: 'drafts/a.ttf', bytes: REGULAR },
        { path: 'drafts/b.ttf', bytes: REGULAR },
      ]).families,
    ).toEqual([
      { name: 'Brand', files: { normal: 'fonts/2023/web/Brand.woff2' } },
      { name: 'Liberation Mono', files: { normal: 'a.ttf' }, source: 'a.ttf' },
      { name: 'Liberation Mono 2', files: { normal: 'drafts/a.ttf' }, source: 'drafts/a.ttf' },
      { name: 'Liberation Mono 3', files: { normal: 'drafts/b.ttf' }, source: 'drafts/b.ttf' },
      { name: 'Liberation Mono 4', files: { normal: 'fonts/2023/Brand.ttf', bold: 'fonts/2023/Brand-Bold.ttf' }, source: 'fonts/2023' },
      { name: 'Liberation Mono 5', files: { normal: 'fonts/2025/Brand.ttf' }, source: 'fonts/2025' },
    ]);
  });

  it('names thousands of copies without starting over for each', () => {
    const lower = jest.spyOn(String.prototype, 'toLowerCase');
    const files = Array.from({ length: 3000 }, (_, index) => ({ path: `${index}/a.ttf`, identity: { family: 'Brand', style: 'normal' as const } }));
    const { families } = groupProjectFonts(files);
    const calls = lower.mock.calls.length;
    lower.mockRestore();
    expect(new Set(families.map(({ name }) => name)).size).toBe(3000);
    expect(calls).toBeLessThan(300_000);
  });

  it('leaves the styles of one font together when each has a folder', () => {
    expect(group([{ path: 'regular/a.ttf', bytes: REGULAR }, { path: 'bold/a.ttf', bytes: BOLD }]).families).toEqual([{ name: 'Liberation Mono', files: { normal: 'regular/a.ttf', bold: 'bold/a.ttf' } }]);
  });

  it('leaves out what would stop the PDF, and says so', () => {
    const cut = REGULAR.slice(0, 6000);
    const { families, unusable } = group([
      { path: 'cut.ttf', bytes: cut },
      { path: 'text.ttf', bytes: new TextEncoder().encode('This is no font at all.') },
      { path: 'empty.otf', bytes: new Uint8Array() },
      { path: 'older-web-font.woff', bytes: REGULAR },
      { path: 'cut.woff2', bytes: webFont('times-roman').slice(0, 900) },
      { path: 'renamed-font.woff2', bytes: REGULAR },
      { path: 'renamed-web-font.ttf', bytes: webFont('times-roman') },
      { path: 'no-outlines.ttf', bytes: without(REGULAR, 'glyf') },
      { path: 'no-letters.ttf', bytes: without(REGULAR, 'cmap') },
    ]);

    expect(families).toEqual([]);
    expect(unusable).toEqual(['cut.ttf', 'cut.woff2', 'empty.otf', 'no-letters.ttf', 'no-outlines.ttf', 'older-web-font.woff', 'renamed-font.woff2', 'renamed-web-font.ttf', 'text.ttf']);
  });

  it.each([
    ['English on Windows', [{ platform: 1, text: Buffer.from('Old') }, { platform: 3, language: 0x04_07, text: utf16('Marke') }, { platform: 3, language: 0x04_09, text: utf16('Brand') }], 'Brand'],
    ['any other language', [{ platform: 9, text: Buffer.from('None') }, { platform: 1, text: Buffer.from('Old') }, { platform: 0, text: utf16('Marke') }], 'Marke'],
    ['the oldest kind', [{ platform: 3, id: 2, text: utf16('Regular') }, { platform: 1, text: Buffer.from('Old') }], 'Old'],
    ['the file when there is none', [{ platform: 3, id: 4, text: utf16('Brand Regular') }], 'the file'],
    ['the file when it is blank', [{ platform: 3, text: utf16('  ') }], 'the file'],
    ['the file when it is far too long', [{ platform: 3, text: utf16('Brand'.repeat(100)) }], 'the file'],
  ])('takes its name from %s', (_from, records, name) => {
    expect(namesOf([{ path: 'the-file.ttf', bytes: named(REGULAR, records) }])).toEqual([name]);
  });

  it.each([
    ['Café Sans', 'Cafe Sans'],
    ['Brand: "x"\n  y', 'Brand x  y'],
    ['3270 Mono', 'Mono'],
    ['源ノ明朝', 'Project font'],
    ['merge', 'Project font'],
    ['B'.repeat(80), 'B'.repeat(64)],
  ])('offers %j under a name that a theme can use', (own, name) => {
    expect(namesOf([{ path: 'a.ttf', bytes: calledBrand(own) }])).toEqual([name]);
  });

  it('keeps fonts apart that come to the same name', () => {
    expect(namesOf([{ path: 'a.ttf', bytes: calledBrand('源ノ明朝') }, { path: 'b.ttf', bytes: calledBrand('源ノ角ゴ') }])).toEqual(['Project font', 'Project font 2']);
  });
});

describe('a name of its own', () => {
  it('adds a number to one that is taken, whatever its capitals', () => {
    expect(distinctName('Brand', ['Other'])).toBe('Brand');
    expect(distinctName('Brand', ['brand', 'Brand 2'])).toBe('Brand 3');
    expect(distinctName('B'.repeat(64), ['B'.repeat(64)])).toBe(`${'B'.repeat(62)} 2`);
  });
});

describe('the files a theme names', () => {
  it.each([
    ['house-theme.yml', 'fonts/a.ttf', 'fonts/a.ttf'],
    ['themes/house.yml', 'fonts/a.ttf', '../fonts/a.ttf'],
    ['themes/x/house.yml', 'themes/fonts/a.ttf', '../fonts/a.ttf'],
    ['fonts/house.yml', 'fonts/a.ttf', 'a.ttf'],
    ['a/b.yml', 'a', '../a'],
  ])('writes the path from %s to %s', (theme, file, written) => {
    expect(pathFromTheme(theme, file)).toBe(written);
  });

  it.each(['fonts/$a.ttf', 'a%20b.ttf', 'GEM_FONTS_DIR/a.ttf'])('does not name %s, which a theme reads as another file', (file) => {
    expect(pathFromTheme('house-theme.yml', file)).toBeUndefined();
    expect(declareFont(family({ normal: file }), 'house-theme.yml')).toBeUndefined();
  });

  it('names a file for every style, and tells which stand in for others', () => {
    expect(declareFont(family({ normal: 'n.ttf', bold: 'b.ttf' }), 'house-theme.yml')).toEqual({
      name: 'Brand',
      paths: { normal: 'n.ttf', bold: 'b.ttf', italic: 'n.ttf', boldItalic: 'b.ttf' },
      replaced: [{ style: 'italic', by: 'normal' }, { style: 'boldItalic', by: 'bold' }],
    });
    expect(declareFont({ ...family({ normal: 'old/n.ttf' }), source: 'old' }, 'house-theme.yml')?.source).toBe('old');
    expect(declareFont(family({ boldItalic: 'z.ttf' }), 'house-theme.yml')?.paths).toEqual({ normal: 'z.ttf', bold: 'z.ttf', italic: 'z.ttf', boldItalic: 'z.ttf' });
  });

  it('names nothing for a font without files', () => {
    expect(declareFont(family({}), 'house-theme.yml')).toBeUndefined();
  });
});

describe('the fonts of a theme', () => {
  const FILE_FOR_ALL = { name: 'Brand', styles: { normal: '../fonts/n.ttf', bold: 'b.ttf', italic: '../fonts/n.ttf', bold_italic: 'b.ttf' } };

  it('says which files the project does not have', () => {
    expect(missingFiles(FILE_FOR_ALL, 'themes/house.yml', new Set(['fonts/n.ttf', 'themes/b.ttf']))).toEqual([]);
    expect(missingFiles(FILE_FOR_ALL, 'themes/house.yml', new Set(['fonts/n.ttf', 'b.ttf']))).toEqual(['b.ttf']);
    expect(missingFiles({ name: 'Own', styles: { normal: 'GEM_FONTS_DIR/notosans-regular-subset.ttf', bold: '/etc/b.ttf', italic: 'GEM_FONTS_DIR/notosans-regular.ttf' } }, 'house.yml', new Set())).toEqual(['/etc/b.ttf', 'GEM_FONTS_DIR/notosans-regular.ttf']);
  });

  it('misses a file that is named with an escape, since the renderer reads the name as it is written', () => {
    const font = { name: 'Brand', styles: { normal: 'fonts/My%20Font.ttf', bold: 'fonts/100%.ttf' } };
    expect(missingFiles(font, 'house.yml', new Set(['fonts/My Font.ttf', 'fonts/100%.ttf']))).toEqual(['fonts/My%20Font.ttf']);
  });

  it('misses none that comes with the renderer, also when it is named without its folder', () => {
    const styles = { normal: 'notoserif-regular-subset.ttf', bold: 'fonts/notoserif-bold-subset.ttf', italic: 'notoserif-gone.ttf' };
    expect(missingFiles({ name: 'Noto Serif', styles }, 'house.yml', new Set())).toEqual(['fonts/notoserif-bold-subset.ttf', 'notoserif-gone.ttf']);
  });

  it('says which styles look like another', () => {
    expect(replacedStyles(FILE_FOR_ALL)).toEqual([{ style: 'italic', by: 'normal' }, { style: 'boldItalic', by: 'bold' }]);
    expect(replacedStyles({ name: 'Brand', styles: { normal: 'n.ttf' } })).toEqual([]);
  });

  it('knows a font by its files', () => {
    const font = { name: 'Other', paths: { normal: '../fonts/n.ttf', bold: 'b.ttf', italic: '../fonts/n.ttf', boldItalic: 'b.ttf' } };
    expect(hasFiles(FILE_FOR_ALL, font)).toBe(true);
    expect(hasFiles({ name: 'Brand', styles: { normal: '../fonts/n.ttf' } }, font)).toBe(false);
  });
});

describe('the built-in fonts', () => {
  it('names Noto Sans as the theme that comes with it does', () => {
    const { families } = readThemeSource(BUNDLED_THEMES.get('default-sans') ?? '');
    expect(families.some((family) => family.name === NOTO_SANS.name && hasFiles(family, NOTO_SANS))).toBe(true);
  });

  it('has only standard fonts that the renderer knows', () => {
    expect(STANDARD_TEXT_FONTS.every((name) => BUILT_IN_FONTS.has(name))).toBe(true);
  });
});
