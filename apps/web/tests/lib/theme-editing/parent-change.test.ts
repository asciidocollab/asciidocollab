import { themeSettingFacts } from '@asciidocollab/shared/theme';
import { previewThemeChange } from '@/lib/theme-editing/parent-change';

const facts = themeSettingFacts();

/** The changes as `key: before → after`, or the reason why there are none. */
function changes(text: string, edit: Parameters<typeof previewThemeChange>[1], files: Record<string, string> = {}) {
  const result = previewThemeChange({ text, path: 'my-theme.yml', files, facts }, edit);
  if ('refused' in result) return result.refused.reason;
  return result.changes.map(({ key, before, after }) => `${key}: ${before.label} → ${after.label}`);
}
const FONTS = Object.fromEntries(['one', 'two'].map((name) => [`${name}.yml`, `extends: default\nfont:\n  catalog:\n    merge: true\n    Brand:\n      normal: ${name}.ttf\n`]));
const basedOn = (...parents: string[]) => ({ kind: 'set-parents', parents }) as const;

describe('what a change of a theme makes different', () => {
  it('lists what another parent changes, and not what the theme sets itself', () => {
    const files = { 'house.yml': 'extends: default\nbase:\n  font-size: 14\nlink:\n  font-color: 0B7285\n' };
    const found = changes('extends: default\nbase:\n  font-size: 12\n', basedOn('./house.yml'), files);
    // The line under a link has the colour of the link.
    expect(found).toEqual(['link.font-color: 428BCA → 0B7285', 'link.text-decoration-color: 428BCA → 0B7285']);
  });

  it('follows what is calculated from a changed value', () => {
    const files = { 'house.yml': 'extends: default\nbase:\n  font-color: FF0000\n' };
    const found = changes('extends: default\nheading:\n  font-color: $base-font-color\n', basedOn('./house.yml'), files);
    expect(found).toEqual(expect.arrayContaining([expect.stringMatching(/^base\.font-color:/), expect.stringMatching(/^heading\.font-color:/)]));
  });

  it('finds nothing when a value equal to that of the parent follows it', () => {
    expect(changes('extends: default\nbase:\n  align: justify\n', { kind: 'reset', keys: ['base.align'] })).toEqual([]);
  });

  it('counts a theme that cannot be used as the default theme alone', () => {
    const found = changes('extends: ./gone.yml\nbase:\n  font-size: 17\n', basedOn('default'));
    expect(found).toEqual(expect.arrayContaining([expect.stringMatching(/^base\.font-size: 10\.5.* → 17/)]));
    expect(changes('extends: default\nbase:\n  font-size: 17\n', basedOn('./gone.yml'))).toEqual(expect.arrayContaining([expect.stringMatching(/^base\.font-size: 17.* → 10\.5/)]));
  });

  it('says of a setting that only one side has that it is not set on the other', () => {
    const files = { 'house.yml': 'extends: default\nrole:\n  brand:\n    font-color: FF0000\n' };
    expect(changes('extends: default\n', basedOn('./house.yml'), files)).toEqual([expect.stringMatching(/^role\.brand\.font-color: Not set → .*FF0000/i)]);
  });

  it('finds nothing when a value as wrong as that of the parent follows it', () => {
    expect(changes('extends: ./house.yml\npage:\n  size: bananas\n', { kind: 'reset', keys: ['page.size'] }, { 'house.yml': 'extends: default\npage:\n  size: bananas\n' })).toEqual([]);
  });

  it('says that a font is no longer there', () => {
    const result = previewThemeChange({ text: 'extends: default\nbase:\n  font-family: Noto Serif\n', path: 'a.yml', files: {}, facts }, basedOn('base'));
    const font = 'changes' in result ? result.changes.find(({ key }) => key === 'base.font-family') : undefined;
    expect([font?.before.isWrong, font?.after.isWrong]).toEqual([false, true]);
  });

  it.each<[string, boolean, string, Record<string, string>, string]>([
    ['fonts for characters that the others lack', true, 'extends: default\n', {}, 'default-with-font-fallbacks'],
    ['another file under the name of a font in use', true, 'extends: ./one.yml\nbase:\n  font-family: Brand\n', FONTS, './two.yml'],
    ['another file under the name of a font that nothing uses', false, 'extends: ./one.yml\n', FONTS, './two.yml'],
    ['the same fonts', false, 'extends: default\n', { 'house.yml': 'extends: default\n' }, './house.yml'],
  ])('knows whether text looks different although no value does: %s', (_, otherFonts, text, files, parent) => {
    expect(previewThemeChange({ text, path: 'my-theme.yml', files, facts }, basedOn(parent))).toMatchObject({ changes: [], otherFonts });
  });

  it('gives the reason why the change cannot be made', () => {
    expect(changes('base: [\n', basedOn('default'))).toBe('unreadable');
  });
});
