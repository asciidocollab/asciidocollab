import type { PdfExtensionCatalogueEntry } from '@asciidocollab/asciidoc-core';
import { parse } from 'yaml';
import { DEFAULT_THEME_YAML } from '../../src/render-config/bundled-themes.generated';
import { canonicalThemeKey, extensionThemeSettings, findSetting, judgeKey, themeSettingFacts } from '../../src/render-config/theme-catalogue';
import { GENERATED_SETTING_FACTS } from '../../src/render-config/theme-facts.generated';
import { SETTING_GROUPS } from '../../src/render-config/theme-labels';

/** What a server lists for one extension. */
function extension(id: string, themeKeys: PdfExtensionCatalogueEntry['manifest']['themeKeys'], available = true): PdfExtensionCatalogueEntry {
  return { manifest: { id, displayName: `The ${id} extension`, description: '', targeting: '', themeKeys, sampleContent: '' }, origin: 'shipped', available };
}

const NARROW = extension('narrow-contents', [
  { key: 'narrow-contents.left', valueKind: 'measurement', description: 'Space between the left margin and the contents list.', default: '72' },
  { key: 'narrow-contents.gutter', valueKind: 'keyword', description: 'How the gutter is drawn.', default: '' },
]);

/** Every dotted path in a parsed theme that ends at a scalar or a list. */
function leafKeys(node: unknown, prefix: readonly string[] = []): string[] {
  if (node === null || typeof node !== 'object' || Array.isArray(node)) return [prefix.join('.')];
  return Object.entries(node).flatMap(([key, value]) => leafKeys(value, [...prefix, key]));
}

/** Where a setting stands in the order of display. */
const at = (key: string) => themeSettingFacts().findIndex((fact) => fact.key === key);

describe('the settings of a theme', () => {
  const facts = themeSettingFacts();

  it('has every setting of the renderer once', () => {
    const keys = facts.map(({ key }) => canonicalThemeKey(key));
    expect(new Set(keys).size).toBe(keys.length);
    const missing = GENERATED_SETTING_FACTS.filter(({ key }) => !key.includes('<type>') && !keys.includes(canonicalThemeKey(key)));
    expect(missing).toEqual([]);
  });

  it('has a setting for each marker of a list with bullets, since their names are fixed', () => {
    expect(facts.filter(({ key }) => /^ulist\.marker\..*\.content$/.test(key)).map(({ key }) => key)).toEqual(
      ['disc', 'circle', 'square', 'checked', 'unchecked'].map((type) => `ulist.marker.${type}.content`),
    );
  });

  it('keeps the order of the groups', () => {
    const order = facts.map(({ group }) => SETTING_GROUPS.findIndex(({ id }) => id === group));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  it('shows the settings of level 1 before those of level 2, and the left part of a header before the right one', () => {
    expect(at('heading.font-color')).toBeLessThan(at('heading.h1-font-color'));
    expect(at('heading.h1-font-color')).toBeLessThan(at('heading.h2-font-size'));
    expect(at('header.recto.left.content')).toBeLessThan(at('header.recto.right.content'));
    expect(at('header.recto.right.content')).toBeLessThan(at('header.verso.left.content'));
  });

  it('knows what a wrong value does, also where nothing special is recorded', () => {
    expect(findSetting('abstract.font-color')?.fact.onInvalid).toEqual({ outcome: 'fails' });
    expect(findSetting('base.font-kerning')?.fact.onInvalid.outcome).toBe('ignored');
    expect(findSetting('page.size')?.fact.onInvalid).toEqual({ outcome: 'ignored', uses: 'A4' });
  });

  it('says so when a documented setting has no effect', () => {
    expect(findSetting('caption.end')?.fact.description).toMatch(/The PDF does not use it\.$/);
    expect(findSetting('horizontal-rhythm')?.fact.description).toMatch(/Only other settings that calculate with it use it\.$/);
  });
});

describe('finding a setting', () => {
  it.each(['heading.h1.font-size', 'heading.h1-font-size', 'heading_h1_font_size', 'heading.h1.font_size'])('finds it written as %s', (written) => {
    expect(findSetting(written)?.fact.key).toBe('heading.h1-font-size');
  });

  it.each([
    ['heading.align', 'heading.text-align'],
    ['table.caption.side', 'table.caption.end'],
    ['literal.font-color', 'codespan.font-color'],
    ['outline-list.indent', 'list.indent'],
    ['blockquote.font-size', 'quote.font-size'],
  ])('finds the older name %s', (older, key) => {
    expect(findSetting(older)?.fact.key).toBe(key);
  });

  it('does not rename a category that is part of a longer name, as the renderer does not', () => {
    expect(findSetting('literal_font_color')).toBeUndefined();
  });

  it.each([
    ['role.removed.font-color', 'role.<name>.font-color', 'removed'],
    ['role.my-role.text-decoration-color', 'role.<name>.text-decoration-color', 'my-role'],
    ['role_Warn_font_color', 'role.<name>.font-color', 'Warn'],
    ['role.note.align', 'role.<name>.text-align', 'note'],
    ['admonition.icon.tip.name', 'admonition.icon.<name>.name', 'tip'],
    ['admonition.icon.my_type.stroke-color', 'admonition.icon.<name>.stroke-color', 'my_type'],
    ['admonition.label.tip.font-color', 'admonition.label.<name>.font-color', 'tip'],
    ['font.catalog.Noto Serif.bold_italic', 'font.catalog', 'Noto Serif'],
  ])('finds %s, with the name its author chose', (written, key, family) => {
    const found = findSetting(written);
    expect([found?.fact.key, found?.family]).toEqual([key, family]);
  });

  it('keeps apart the label of every admonition and that of one', () => {
    expect(findSetting('admonition.label.font-color')).toEqual({ fact: expect.objectContaining({ key: 'admonition.label.font-color' }) });
  });

  it.each(['made.up.key', 'heading.h1.font-colour-ish', 'role.removed.gubbins', 'role.font-color', 'role.<name>.font-color', 'font.catalog-merge'])('finds nothing for %s', (key) => {
    expect(findSetting(key)).toBeUndefined();
  });

  it('finds the switch that keeps the fonts of the parent, which is no font', () => {
    expect(findSetting('font.catalog.merge')).toEqual({ fact: expect.objectContaining({ key: 'font.catalog' }) });
  });
});

describe('judging a name in a theme', () => {
  it('knows every name the default theme sets', () => {
    const judged = leafKeys(parse(DEFAULT_THEME_YAML)).map((key) => [key, judgeKey(key).state]);
    expect(judged.length).toBeGreaterThan(100);
    expect(judged.filter(([, state]) => state !== 'known' && state !== 'plausible')).toEqual([]);
  });

  it.each([
    ['page.margin-left', 'page.margin'],
    ['page.margin.top', 'page.margin'],
    ['sidebar.padding-left', 'sidebar.padding'],
    ['example.border-top-width', 'example.border-width'],
    ['heading.font-colour', 'heading.font-color'],
    ['Page.Layout', 'page.layout'],
    ['role.Warn.Font-Color', 'role.Warn.font-color'],
  ])('names the setting that works instead of %s', (written, use) => {
    expect(judgeKey(written)).toEqual({ state: 'other-name', use });
  });

  it('accepts a name with capitals that its author chose', () => {
    expect(judgeKey('role.Warn.font-color')).toMatchObject({ state: 'known', family: 'Warn' });
    expect(judgeKey('font.catalog.Noto Serif.bold')).toMatchObject({ state: 'known', family: 'Noto Serif' });
    expect(judgeKey('font.catalog.Fira.Code.bold_italic')).toMatchObject({ state: 'known', family: 'Fira.Code' });
    expect(judgeKey('font.catalog.Fira.Code')).toMatchObject({ state: 'known', family: 'Fira.Code' });
    expect(judgeKey('font.catalog.Fira.Code.Normal')).toEqual({ state: 'other-name', use: 'font.catalog.Fira.Code.normal' });
  });

  it.each([
    ['Role.R.font-color', 'role.R.font-color'],
    ['ROLE_O_Font-Color', 'role_O_font-color'],
    ['Admonition.icon.Tip.Size', 'admonition.icon.Tip.size'],
    ['Font.Catalog.F.bold', 'font.catalog.F.bold'],
  ])('keeps the name its author chose in the advice for %s', (key, use) => {
    expect(judgeKey(key)).toEqual({ state: 'other-name', use });
  });

  it.each(['brand.accent-color', 'heading.brand-size'])('leaves %s alone, which other settings may calculate with', (key) => {
    expect(judgeKey(key)).toEqual({ state: 'plausible' });
  });

  it.each(['gibberish', 'role.removed.gubbins', 'heading.fnt-clr', 'heading.bold'])('reports %s, which nothing reads', (key) => {
    expect(judgeKey(key)).toEqual({ state: 'unknown' });
  });
});

describe('the settings of extensions', () => {
  const contributed = extensionThemeSettings([NARROW], ['narrow-contents']);

  it('has those of an extension the project enabled and the server still offers', () => {
    expect(contributed.map(({ key }) => key)).toEqual(['narrow-contents.left', 'narrow-contents.gutter']);
    expect(extensionThemeSettings([NARROW], [])).toEqual([]);
    expect(extensionThemeSettings([{ ...NARROW, available: false }], ['narrow-contents'])).toEqual([]);
  });

  it('says what is known about them', () => {
    expect(contributed[0]).toMatchObject({
      group: 'extensions',
      section: 'The narrow-contents extension',
      label: 'Narrow contents left',
      contributedBy: 'The narrow-contents extension',
      defaultValue: '72',
      forms: [{ kind: 'length' }],
    });
  });

  it('claims no default where the manifest leaves it empty, and no words it does not list', () => {
    expect(contributed[1]).not.toHaveProperty('defaultValue');
    expect(contributed[1].forms).toEqual([{ kind: 'unknown' }]);
  });

  it('come after those of the renderer, and are found in any spelling', () => {
    const facts = themeSettingFacts(contributed);
    expect(facts.slice(-2)).toEqual(contributed);
    expect(facts).toHaveLength(themeSettingFacts().length + 2);
    for (const key of ['narrow-contents.left', 'narrow_contents_left']) {
      expect(findSetting(key, contributed)?.fact).toBe(contributed[0]);
      expect(judgeKey(key, facts).state).toBe('known');
    }
    expect(judgeKey('narrow-contents.gutter').state).toBe('unknown');
  });

  it('are read with the capitals that the extension gives them', () => {
    const facts = themeSettingFacts(extensionThemeSettings([extension('licence', [{ key: 'licensePage.font-color', valueKind: 'colour', description: 'Its colour.' }])], ['licence']));
    expect(judgeKey('licensePage.font-color', facts).state).toBe('known');
    expect(judgeKey('licensePage_font_color', facts).state).toBe('known');
    expect(judgeKey('licensepage.font-color', facts)).toEqual({ state: 'other-name', use: 'licensePage.font-color' });
  });

  it('replace a setting of the renderer they explain anew', () => {
    const [layout] = extensionThemeSettings([extension('spread', [{ key: 'page.layout', valueKind: 'string', description: 'Also takes `spread`.' }])], ['spread']);
    const facts = themeSettingFacts([layout]);
    expect(facts.filter(({ key }) => key === 'page.layout')).toEqual([layout]);
    expect(findSetting('page.layout', facts)?.fact).toBe(layout);
  });
});
