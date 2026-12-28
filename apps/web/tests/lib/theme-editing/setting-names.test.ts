import { effectiveSettings, findSetting, readThemeSource, themeSettingFacts } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { familyOf, nameIn, settingsOfName, themeNames, type NameFamily } from '@/lib/theme-editing/setting-names';

const facts = themeSettingFacts();

function read(text: string) {
  const source = readThemeSource(text);
  return { source, settings: effectiveSettings({ source, chain: projectThemeChain('a.yml', text, {}), facts }) };
}
const names = (text: string, family: NameFamily) => {
  const { source, settings } = read(text);
  return themeNames(source, settings, family);
};
const familyOfKey = (key: string) => familyOf(findSetting(key)?.fact ?? { key });
const namedIn = (text: string, family: NameFamily) => read(text).source.definitions.map((definition) => nameIn(definition, family)?.name);

describe('the name that a line is about', () => {
  it.each<[string, NameFamily, (string | undefined)[]]>([
    ['role:\n  my-role:\n    font-color: FF0000\n', 'role', ['my-role']],
    ['role_warning_font-color: FF0000\n', 'role', ['warning']],
    ['role:\n  warning_border:\n    color: FF0000\n', 'role', ['warning']],
    ['role:\n  warning:\n    shine: 5\n', 'role', ['warning']],
    ['role:\n  warning:\n', 'role', ['warning']],
    ['role:\n  warning: 5\n', 'role', [undefined]],
    ['admonition:\n  label:\n    font-color: FF0000\n    tip:\n      font-color: FF0000\n  icon:\n    brand:\n      size: 20\n', 'admonition', [undefined, 'tip', 'brand']],
    ['base:\n  font-size: 12\n', 'role', [undefined]],
  ])('%j as %s', (text, family, expected) => {
    expect(namedIn(text, family)).toEqual(expected);
  });
});

describe('the names to choose from', () => {
  it('has each once, those of this theme apart from those of its parents', () => {
    const { own, kept, inherited, usual } = names('extends: default\nrole:\n  zebra:\n    font-size: 9\n  lead:\n    font-size: 14\nrole_zebra_font_color: FF0000\n', 'role');
    expect(own).toEqual(['lead', 'zebra']);
    expect(kept).toEqual(['lead']);
    expect(inherited).toContain('subtitle');
    expect(inherited).not.toContain('lead');
    expect(usual).toEqual([]);
  });

  it('has the kinds of admonition that every document can use', () => {
    const { own, kept, usual } = names('extends: base\nadmonition:\n  label:\n    tip:\n      font-color: FF0000\n    brand:\n      font-color: FF0000\n', 'admonition');
    expect(own).toEqual(['brand', 'tip']);
    expect(kept).toEqual(['tip']);
    expect(usual).toEqual(['caution', 'important', 'note', 'warning']);
  });
});

describe('the settings of one name', () => {
  it('has every one, with what the theme says about those that it sets', () => {
    const { settings } = read('role:\n  warning:\n    font-color: FF0000\n');
    const own = settingsOfName(settings, facts, 'role', 'warning');
    expect(own.get('role.warning.font-color')).toBe(settings.get('role.warning.font-color'));
    expect(own.get('role.warning.border-width')).toMatchObject({ state: 'inherited', family: 'warning' });
    expect(own.size).toBe(facts.filter((fact) => fact.key.startsWith('role.')).length);
  });

  it('tells what a name is for', () => {
    expect(['role.x.font-size', 'admonition.icon.x.size', 'base.font-size', 'font.catalog.<name>.normal'].map((key) => familyOfKey(key))).toEqual(['role', 'admonition', undefined, undefined]);
  });
});
