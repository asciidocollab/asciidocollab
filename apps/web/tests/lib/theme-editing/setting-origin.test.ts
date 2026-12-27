import { effectiveSettings, readThemeSource } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { isWritten, limitTexts, originText, sourceText, valueLabel } from '@/lib/theme-editing/setting-origin';

function settingsOf(text: string, files: Record<string, string> = {}, projectOptions: Record<string, string> = {}) {
  return effectiveSettings({ source: readThemeSource(text), chain: projectThemeChain('themes/my-theme.yml', text, files), projectOptions });
}

function setting(settings: ReturnType<typeof settingsOf>, key: string) {
  const found = settings.get(key);
  if (found === undefined) throw new Error(`no setting ${key}`);
  return found;
}

const origin = (settings: ReturnType<typeof settingsOf>, key: string) => originText(setting(settings, key), settings);

describe('where a value comes from', () => {
  it('names the theme that sets it, this one first', () => {
    const settings = settingsOf('extends: ./house-theme.yml\nbase:\n  font-size: 12\n', { 'themes/house-theme.yml': 'extends: default\nlink:\n  font-color: 0B7285\n' });
    expect(origin(settings, 'base.font-size')).toEqual({ kind: 'own', text: 'Set in this theme' });
    expect(origin(settings, 'link.font-color')).toEqual({ kind: 'parent', text: 'From house-theme.yml' });
    expect(origin(settings, 'page.size')).toEqual({ kind: 'parent', text: 'From the default theme' });
  });

  it('names the general setting it follows, by what differs', () => {
    const settings = settingsOf('extends: default\n');
    expect(origin(settings, 'heading.h2-font-color')).toEqual({ kind: 'follows', text: 'Same as “all levels”' });
    expect(origin(settings, 'sidebar.font-color').text).toBe('Same as “Text › Colour”');
  });

  it('says when a value is the one it would have anyway', () => {
    const settings = settingsOf('extends: default\npage:\n  size: A4\nheading:\n  h2-font-color: 333333\n');
    expect(origin(settings, 'page.size')).toEqual({ kind: 'equal', text: 'Set in this theme, to the same value as the default theme' });
    expect(origin(settings, 'heading.h2-font-color')).toEqual({ kind: 'equal', text: 'Set in this theme, to the same value as “all levels”' });
  });

  it('says that nothing sets it', () => {
    expect(origin(settingsOf('extends: default\n'), 'page.background-image')).toEqual({ kind: 'unset', text: 'Not set by any theme' });
    // With no theme to be equal to, a value is simply set.
    expect(origin(settingsOf('page:\n  size: A4\n'), 'page.size').kind).toBe('own');
  });

  it('says that a theme it is based on is missing: nothing of this one is used', () => {
    const settings = settingsOf('extends: ./gone-theme.yml\npage:\n  size: A4\n');
    expect(origin(settings, 'page.size')).toEqual({ kind: 'unused', text: 'Set in this theme, but not used' });
    expect(origin(settings, 'page.layout').kind).toBe('unknown');
  });

  it('counts a setting of a block that a later one replaces as written, without effect', () => {
    const settings = settingsOf('extends: default\nrole:\n  warning:\n    font-style: bold\n  warning:\n    font-color: FF0000\n');
    const lost = [...settings].find(([key]) => key === 'role.warning.font-style');
    if (lost !== undefined) {
      expect(isWritten(lost[1])).toBe(true);
      expect(origin(settings, 'role.warning.font-style').kind).toBe('unused');
    }
    expect(isWritten(setting(settings, 'role.warning.font-color'))).toBe(true);
    expect(isWritten(setting(settings, 'page.size'))).toBe(false);
  });

  it('has no source for a value that only the renderer fills in', () => {
    const settings = settingsOf('');
    const size = setting(settings, 'page.size');
    expect(sourceText(size, { renderer: true }, settings)).toBeUndefined();
    expect(sourceText(size, { follows: 'no.such-setting' }, settings)).toBe('“no.such-setting”');
  });
});

describe('a value in words', () => {
  const settings = settingsOf('extends: default\n');
  it.each([
    ['base.font-size', 10.5, '10.5 pt'],
    ['base.font-size', '1em', '1em'],
    ['base.font-color', 'transparent', 'None'],
    ['base.text-align', 'center', 'Centre'],
    ['page.margin', [36, 48], '[36, 48]'],
    ['base.font-color', undefined, 'Not set'],
    ['base.line-height', 1.5, '1.5'],
  ])('%s as %p reads %s', (key, value, text) => {
    expect(valueLabel(key, setting(settings, key), value)).toBe(text);
  });
});

const limits = (settings: ReturnType<typeof settingsOf>, key: string) => limitTexts(setting(settings, key), settings);

describe('what a change does not reach', () => {
  it('names the parts with a value of their own', () => {
    const settings = settingsOf('extends: default\nheading:\n  font-color: 1A4E8A\n  h2-font-color: FF0000\n');
    expect(limits(settings, 'heading.font-color')).toEqual(['Level 2 has its own value and will not change.']);
  });

  it('says so as well while the general setting is not set here', () => {
    const settings = settingsOf('extends: default\nheading:\n  h2-font-color: FF0000\n  h3-font-color: FF0000\n');
    expect(limits(settings, 'heading.font-color')).toEqual(['Level 2 and level 3 have their own values and will not change.']);
    expect(limits(settingsOf('extends: default\n'), 'base.font-color')).toEqual([]);
  });

  it('leaves out what this theme calculates from it, which follows', () => {
    const settings = settingsOf('extends: default\nheading:\n  font-color: 1A4E8A\n  h2-font-color: $heading-font-color\n');
    expect(limits(settings, 'heading.font-color').join(' ')).not.toContain('evel 2');
  });

  it('names a role with a hyphen in its name that is calculated from it further up', () => {
    const settings = settingsOf('role:\n  big-red:\n    font-size: $base_font_size * 2\nbase:\n  font-size: 12\n');
    expect(limits(settings, 'base.font-size').join(' ')).toMatch(/big-red.*calculated further up in the file/i);
  });

  it('names what is calculated from it further up, which has the value of before', () => {
    const settings = settingsOf('heading:\n  h1-font-size: $base_font_size * 2\n  h2-font-size: $base_font_size\nbase:\n  font-size: 14\ncode:\n  font-size: $base_font_size\n');
    expect(limits(settings, 'base.font-size')).toContain('Headings › Level 1 › Size and Headings › Level 2 › Size are calculated further up in the file and will not change.');
    expect(limits(settings, 'base.font-size').join(' ')).not.toMatch(/code/i);
    const one = settingsOf('code:\n  font-size: $base_font_size\nbase:\n  font-size: 14\n');
    expect(limits(one, 'base.font-size')).toContain('Code › Whole block › Size is calculated further up in the file and will not change.');
    expect(limits(settingsOf('base:\n  font-size: 14\ncode:\n  font-size: $base_font_size\n'), 'base.font-size').join(' ')).not.toContain('calculated');
  });

  it('counts what is too much to name', () => {
    const settings = settingsOf('extends: default\nheading:\n  font-color: 1A4E8A\n  h1-font-color: FF0000\n  h2-font-color: FF0000\n  h3-font-color: FF0000\n  h4-font-color: FF0000\n  h5-font-color: FF0000\n');
    const [text] = limits(settings, 'heading.font-color');
    expect(text).toMatch(/^.+, .+, .+ and \d+ more have their own values and will not change\.$/);
  });

  it('names what a parent has calculated already', () => {
    expect(limits(settingsOf('extends: default\nbase:\n  font-size: 14\n'), 'base.font-size')).toEqual(['Smallest size, large size and small size have their own values and will not change.']);
  });

  it('says that the options of the project decide for exports', () => {
    const settings = settingsOf('extends: default\n', {}, { 'pdf-page-size': 'Letter' });
    expect(limits(settings, 'page.size')).toEqual(['This project’s PDF options set the size to Letter, so its exports use that. The sample does not show it.']);
  });

  it('says so of an option that is only on or off', () => {
    expect(limits(settingsOf('extends: default\n', {}, { hyphens: '' }), 'base.hyphens')[0]).toMatch(/^This project’s PDF options set the .+ to (On|Yes)/);
  });

  it('tells what replaces it for a printing press', () => {
    const settings = settingsOf('extends: default\npage:\n  margin: 1in\n  margin-inner: 2in\n');
    expect(limits(settings, 'page.margin').join(' ')).toContain('used instead in a PDF for a printing press');
  });
});
