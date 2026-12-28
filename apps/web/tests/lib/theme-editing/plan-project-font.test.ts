import { effectiveSettings, loadThemeChain, readThemeSource, resolveThemeChain } from '@asciidocollab/shared/theme';
import { planThemeEdit, type SeenValue } from '@/lib/theme-editing/plan-theme-edit';
import type { DeclaredFont } from '@/lib/theme-editing/project-fonts';
import { applyTextEdits } from '@/lib/theme-editing/theme-text';

const BRAND: DeclaredFont = { name: 'Brand', paths: { normal: 'fonts/a.ttf', bold: 'fonts/b.ttf', italic: 'fonts/a.ttf', boldItalic: 'fonts/b.ttf' } };
const STYLES = '      normal: fonts/a.ttf\n      bold: fonts/b.ttf\n      italic: fonts/a.ttf\n      bold_italic: fonts/b.ttf\n';

function chainOf(text: string, files: Readonly<Record<string, string>>) {
  return loadThemeChain({ path: 'my-theme.yml', text, resolvePath: (_from, target) => target, readTheme: (path) => files[path] });
}

/** The file with the font for a setting, or the reason against it. */
function use(text: string, { font = BRAND, key = 'base.font-family', files = {}, seen }: { font?: DeclaredFont; key?: string; files?: Readonly<Record<string, string>>; seen?: SeenValue } = {}) {
  const chain = chainOf(text, files);
  const plan = planThemeEdit(text, { kind: 'use-project-font', key, font, seen }, { settings: effectiveSettings({ source: readThemeSource(text), chain }), families: resolveThemeChain(chain).result.fontFamilies });
  return 'refused' in plan ? plan.refused : applyTextEdits(text, plan.edits);
}

/** The fonts a theme can use after all themes it extends. */
const fontsOf = (text: unknown): readonly string[] => resolveThemeChain(chainOf(String(text), {})).result.fontFamilies.map(({ name }) => name);

describe('using a font of the project', () => {
  it('declares it, keeps the fonts there are, and sets it', () => {
    const after = use('extends: default\nbase:\n  font-family: Noto Serif # body\n');

    expect(after).toBe(`extends: default\nbase:\n  font-family: Brand # body\nfont:\n  catalog:\n    merge: true\n    Brand:\n${STYLES}`);
    expect(fontsOf(after)).toEqual(expect.arrayContaining(['Noto Serif', 'M+ 1mn', 'Brand']));
  });

  it('does not replace a font that came into the file after the member saw it', () => {
    const now = 'extends: default\nbase:\n  font-family: Courier\n';
    expect(use(now, { seen: { text: 'Noto Serif' } })).toEqual({ reason: 'changed', text: 'Courier' });
    expect(use(now, { seen: { text: undefined } })).toEqual({ reason: 'changed', text: 'Courier' });
    expect(use('extends: default\n', { seen: { text: 'Courier' } })).toEqual({ reason: 'changed', text: undefined });
    expect(use(now, { seen: { text: 'Courier' } })).toContain('font-family: Brand');

    // A colleague chose the same.
    const same = `extends: default\nfont:\n  catalog:\n    merge: true\n    Brand:\n${STYLES}base:\n  font-family: Brand\n`;
    expect(use(same, { seen: { text: undefined } })).toBe(same);
  });

  it('works in a file that has nothing yet, and under a name that needs quotes', () => {
    const after = use('', { font: { ...BRAND, name: 'No' } });
    expect(after).toBe(`extends: default\nfont:\n  catalog:\n    merge: true\n    'No':\n${STYLES}base:\n  font-family: 'No'\n`);
  });

  it('adds it to a catalogue that keeps the fonts already', () => {
    const before = 'extends: default\nfont:\n  catalog:\n    merge: true # keep\n    Other: o.ttf\nheading:\n  font-family: Other\n';
    expect(use(before)).toBe(`extends: default\nfont:\n  catalog:\n    merge: true # keep\n    Other: o.ttf\n    Brand:\n${STYLES}heading:\n  font-family: Other\nbase:\n  font-family: Brand\n`);
  });

  it('leaves a catalogue as it is that has every font the theme uses', () => {
    const before = 'font:\n  catalog:\n    Other: o.ttf\nbase:\n  font-family: Other\ncode:\n  font-family: Courier\n';
    const after = use(before, { key: 'heading.font-family' });
    expect(after).toBe(`font:\n  catalog:\n    Other: o.ttf\n    Brand:\n${STYLES}base:\n  font-family: Other\ncode:\n  font-family: Courier\nheading:\n  font-family: Brand\n`);
  });

  it.each(['', '    merge: false\n'])('brings back the inherited fonts that a catalogue lost and the theme uses (%j)', (merge) => {
    const after = use(`extends: default\nfont:\n  catalog:\n${merge}    Other: o.ttf\n`);
    expect(after).toContain('merge: true');
    expect(after).not.toContain('merge: false');
    expect(fontsOf(after)).toEqual(expect.arrayContaining(['Noto Serif', 'Other', 'Brand']));
  });

  it.each([
    ['this theme', `font:\n  catalog:\n    merge: true\n    Mine:\n${STYLES}`, {}],
    ['a theme it extends', 'extends: house.yml\n', { 'house.yml': `font:\n  catalog:\n    Mine:\n${STYLES}` }],
  ])('does not declare it again when %s has the same files', (_where, before, files) => {
    expect(use(before, { files })).toBe(`${before}base:\n  font-family: Mine\n`);
  });

  it.each([
    ['Brand', 'font:\n  catalog:\n    merge: true\n    Brand: other.ttf\n'],
    ['Noto Serif', 'extends: default\n'],
    ['Helvetica', ''],
  ])('takes another name when %s is another font already', (name, before) => {
    const after = use(before, { font: { ...BRAND, name } });
    expect(after).toContain(`    ${name} 2:\n${STYLES}`);
    expect(after).toContain(`font-family: ${name} 2\n`);
  });

  it('writes between braces and with the line ends of the file', () => {
    expect(use('font: {catalog: {merge: true, Other: o.ttf}}\nbase: {font-size: 9}\n')).toBe(
      'font: {catalog: {merge: true, Other: o.ttf, Brand: {normal: fonts/a.ttf, bold: fonts/b.ttf, italic: fonts/a.ttf, bold_italic: fonts/b.ttf}}}\nbase: {font-size: 9, font-family: Brand}\n',
    );
    expect(use('base:\r\n  font-size: 9\r\n')).toBe(`base:\r\n  font-size: 9\r\n  font-family: Brand\r\nfont:\r\n  catalog:\r\n    merge: true\r\n    Brand:\r\n${STYLES.replaceAll('\n', '\r\n')}`);
  });

  it('fills in headings that have nothing under them', () => {
    expect(use('font:\n  catalog:\nbase:\n')).toBe(`font:\n  catalog:\n    merge: true\n    Brand:\n${STYLES}base:\n  font-family: Brand\n`);
  });

  it('cannot add a line through a name or a path', () => {
    const after = use('', { font: { ...BRAND, paths: { ...BRAND.paths, normal: 'a: b\n#c.ttf' } } });
    expect(readThemeSource(String(after)).families).toEqual([{ name: 'Brand', styles: { normal: 'a: b\n#c.ttf', bold: 'fonts/b.ttf', italic: 'fonts/a.ttf', bold_italic: 'fonts/b.ttf' } }]);
    expect(use('', { font: { ...BRAND, name: 'a: b\nc' } })).toEqual({ reason: 'name', problem: 'characters' });
  });

  it('is refused where the file is shared, cannot be read or has no such setting', () => {
    expect(use('a: &a\n  merge: true\nfont:\n  catalog: *a\n')).toMatchObject({ reason: 'shared' });
    expect(use('base: [')).toEqual({ reason: 'unreadable' });
    expect(use('', { key: 'no.such' })).toEqual({ reason: 'unknown-setting' });
  });
});
