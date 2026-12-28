import { effectiveSettings, type EffectiveSetting } from '../../src/print-appearance/effective-settings';
import { loadThemeChain } from '../../src/print-appearance/theme-chain';
import { readThemeSource } from '../../src/print-appearance/theme-source';
import { extensionThemeSettings, themeSettingFacts } from '../../src/render-config/theme-catalogue';
import { expectWithinBudget } from './perf-budget';

const MY = 'my-theme.yml';

/** The settings of a theme among other files of a project, which all are in one folder. */
function settingsOf(text: string, files: Readonly<Record<string, string>> = {}, projectOptions: Readonly<Record<string, string>> = {}): ReadonlyMap<string, EffectiveSetting> {
  const chain = loadThemeChain({ path: MY, text, resolvePath: (_from, target) => target.replace('./', ''), readTheme: (path) => files[path] });
  return effectiveSettings({ source: readThemeSource(text), chain, projectOptions });
}

const lines = (definitions: EffectiveSetting['usedBy'] | undefined) => definitions?.map(({ line }) => line);

describe('a value beside the one it would have without this theme', () => {
  it.each([
    ['base:\n  line-height: 1.1429\n', 'base.line-height', true],
    ['base:\n  line-height: 1.143\n', 'base.line-height', false],
    ['heading:\n  margin-top: 4.8\n', 'heading.margin-top', true],
  ])('is equal when no page can show the difference: %p', (text, key, equal) => {
    expect(settingsOf(`extends: default\n${text}`).get(key)?.equalsInherited).toBe(equal);
  });
});

describe('a role without a value, which takes away the one that its text would have', () => {
  const ROLE = 'role:\n  heading-code:\n    font-color: ~\n';
  const KEY = 'role.heading-code.font-color';

  it('differs from a role that says nothing', () => {
    expect(settingsOf(`extends: default\n${ROLE}`).get(KEY)).toMatchObject({ state: 'defined', value: null, inherited: {}, equalsInherited: false, judgement: { state: 'accepted' } });
  });

  it('is the same as in a parent, and takes away the value of a parent', () => {
    expect(settingsOf(`extends: ./house.yml\n${ROLE}`, { 'house.yml': ROLE }).get(KEY)?.equalsInherited).toBe(true);
    expect(settingsOf(`extends: ./house.yml\n${ROLE}`, { 'house.yml': ROLE.replace('~', 'FF0000') }).get(KEY)).toMatchObject({ value: null, inherited: { value: 'FF0000' }, equalsInherited: false });
  });

  it('comes from the parent that has it', () => {
    expect(settingsOf('extends: ./house.yml\n', { 'house.yml': ROLE }).get(KEY)).toMatchObject({ state: 'inherited', value: null, origin: { theme: { path: 'house.yml' }, line: 3 } });
  });

  it('is no value anywhere else', () => {
    expect(settingsOf('extends: default\nmenu:\n  font-color: ~\n').get('menu.font-color')).toMatchObject({ state: 'defined', equalsInherited: true });
  });
});

/** How the text of an image's caption is aligned. */
const alignOf = (yaml: string) => settingsOf(yaml).get('image.caption.text-align');

describe('where the value of a setting comes from', () => {
  it('names the theme and the line that sets an inherited one', () => {
    const setting = settingsOf('extends: ./house.yml', { 'house.yml': 'extends: default\nbase:\n  font-size: 11\n' }).get('base.font-size');
    expect(setting).toMatchObject({ state: 'inherited', value: 11, origin: { theme: { name: './house.yml', kind: 'project', path: 'house.yml' }, line: 3 } });
    expect(setting?.definition).toBeUndefined();
  });

  it('names a theme that comes with the renderer', () => {
    const setting = settingsOf('extends: default').get('page.size');
    expect(setting).toMatchObject({ value: 'A4', origin: { theme: { name: 'default', kind: 'bundled' } } });
  });

  it('gives the place in this theme and the value it would have without it', () => {
    const setting = settingsOf('extends: default\npage:\n  size: Letter\n').get('page.size');
    expect(setting).toMatchObject({
      state: 'defined',
      value: 'Letter',
      origin: { theme: { path: MY }, line: 3 },
      definition: { text: 'Letter', line: 3 },
      judgement: { state: 'accepted' },
      inherited: { value: 'A4', origin: { theme: { name: 'default' } } },
      equalsInherited: false,
    });
  });

  it('follows the more general setting when no theme sets it', () => {
    const settings = settingsOf('base:\n  font-color: 112233\nheading:\n  font-color: 445566\n');
    expect(settings.get('heading.h2-font-color')).toMatchObject({ state: 'inherited', value: '445566', origin: { follows: 'heading.font-color' } });
    expect(settings.get('abstract.font-color')).toMatchObject({ value: '112233', origin: { follows: 'base.font-color' } });
  });

  it('follows it through a setting that has no value either', () => {
    expect(settingsOf('base:\n  font-color: 112233\n').get('heading.h2-font-color')).toMatchObject({ value: '112233', origin: { follows: 'heading.font-color' } });
  });

  it('follows it past a setting that a theme empties', () => {
    const setting = settingsOf('extends: ./a.yml\nheading:\n  font-color: ~\n', { 'a.yml': 'base:\n  font-color: 112233\nheading:\n  font-color: 445566\n' }).get('heading.font-color');
    expect(setting).toMatchObject({ state: 'defined', value: '112233', origin: { follows: 'base.font-color' }, inherited: { value: '445566' } });
  });

  it('takes the first of several that is set, and what the last one comes to when none is', () => {
    const own = 'image:\n  caption:\n    align: right\n';
    expect(alignOf(`caption:\n  align: left\n  text-align: center\n${own}`)).toMatchObject({ value: 'center', origin: { follows: 'caption.text-align' } });
    expect(alignOf(`caption:\n  align: left\n${own}`)).toMatchObject({ value: 'right', origin: { follows: 'image.caption.align' } });
    expect(alignOf('caption:\n  align: center\n')).toMatchObject({ value: 'center', origin: { follows: 'image.caption.align' } });
    expect(alignOf('base:\n  text-align: justify\n')).toMatchObject({ value: 'justify' });
  });

  it('gives a number in code no colour of its own when no theme does', () => {
    const settings = settingsOf('base:\n  font-color: 112233\n');
    expect(settings.get('conum.font-color')).not.toHaveProperty('value');
    expect(settings.get('callout-list.marker-font-color')).not.toHaveProperty('value');
  });

  it.each([
    ['112233', '112233', '112233'],
    ["['112233', '445566']", ['112233', '445566'], '112233'],
    ["['112233', '445566', '778899']", ['112233', '445566'], '112233'],
    ["['112233', '445566', '778899', 'AABBCC']", ['112233', 'AABBCC'], '112233'],
  ])('takes the lines in a table from its top and left border, and the one below the head from those: %s', (border, grid, head) => {
    const settings = settingsOf(`table:\n  border-color: ${border}\n`);
    expect(settings.get('table.grid-color')).toMatchObject({ value: grid, origin: { follows: 'table.border-color' } });
    expect(settings.get('table.head.border-bottom-color')).toMatchObject({ value: head, origin: { follows: 'table.grid-color' } });
  });

  it('takes the lines in a table from the top and left border for its style and width as well', () => {
    const settings = settingsOf('table:\n  border-style: [solid, dashed, solid, dotted]\n  border-width: [1, 2, 3, 4]\n');
    expect(settings.get('table.grid-width')).toMatchObject({ value: [1, 4] });
    expect(settings.get('table.grid-style')).toMatchObject({ value: ['solid', 'dotted'] });
    expect(settings.get('table.head.border-bottom-style')).toMatchObject({ value: 'solid', origin: { follows: 'table.grid-style' } });
  });

  it('has no value to show for the line below the head when the lines between the rows have none', () => {
    expect(settingsOf("table:\n  grid-color: [~, '445566']\n").get('table.head.border-bottom-color')).not.toHaveProperty('value');
  });

  it('takes one colour in four numbers as it is', () => {
    const settings = settingsOf('table:\n  grid-color: [0, 50, 100, 0]\n');
    expect(settings.get('table.head.border-bottom-color')).toMatchObject({ value: settings.get('table.grid-color')?.value });
  });

  it('knows what the renderer fills in after it has read the themes', () => {
    const settings = settingsOf('codespan:\n  font-family: M+ 1mn\n');
    expect(settings.get('code.font-family')).toMatchObject({ value: 'M+ 1mn', origin: { follows: 'codespan.font-family' } });
    expect(settings.get('base.line-height')).toMatchObject({ value: 1, origin: { renderer: true } });
  });

  it('fills in what this theme has when a value is the same as without it', () => {
    const setting = settingsOf('codespan:\n  font-family: M+ 1mn\ncode:\n  font-family: M+ 1mn\n').get('code.font-family');
    expect(setting).toMatchObject({ equalsInherited: true, inherited: { origin: { follows: 'codespan.font-family' } } });
  });

  it('knows what the converter sets where no theme does', () => {
    const settings = settingsOf('quotes: [«, »]\n');
    expect(settings.get('toc.hanging-indent')).toMatchObject({ state: 'inherited', value: 0, origin: { renderer: true } });
    expect(settings.get('quotes')).toMatchObject({ state: 'defined', value: ['«', '»', '‘', '’'], inherited: { value: ['“', '”', '‘', '’'] }, equalsInherited: false });
  });

  it('gives a colour as six digits, however it is written', () => {
    const settings = settingsOf('base:\n  font-color: f00\nlink:\n  font-color: [0, 128, 255]\ntable:\n  border-color: [1, 2]\n');
    expect([settings.get('base.font-color')?.value, settings.get('link.font-color')?.value, settings.get('table.border-color')?.value]).toEqual(['FF0000', '0080FF', ['000001', '000002']]);
  });

  it('has nothing to say about a setting that has no value anywhere', () => {
    const setting = settingsOf('').get('page.background-color');
    expect(setting).toMatchObject({ state: 'inherited' });
    expect(setting?.origin).toBeUndefined();
    expect(setting?.value).toBeUndefined();
  });

  it('keeps `false` where it means something, and follows on where it does not', () => {
    const settings = settingsOf('base: {font-family: Courier}\ntitle-page: false\nheading:\n  font-family: false\n');
    expect(settings.get('title-page')).toMatchObject({ state: 'defined', value: false });
    expect(settings.get('heading.font-family')).toMatchObject({ value: 'Courier', origin: { follows: 'base.font-family' } });
  });
});

describe('values that are the same as those of the parent', () => {
  it.each([
    ['base:\n  font-color: "#333333"\n', 'base.font-color'],
    ['base:\n  font-size: 10.5pt\n', 'base.font-size'],
    ['page:\n  margin: [0.5in, 0.67in, 0.67in, 0.67in]\n', 'page.margin'],
    ['link:\n  font-color: 428BCA\n', 'link.font-color'],
  ])('are found although they are written differently: %j', (text, key) => {
    expect(settingsOf(`extends: default\n${text}`).get(key)).toMatchObject({ state: 'defined', equalsInherited: true });
  });

  it('are found when the setting would follow another one of this theme', () => {
    const setting = settingsOf('heading:\n  font-color: 445566\n  h2-font-color: 445566\n').get('heading.h2-font-color');
    expect(setting).toMatchObject({ equalsInherited: true, inherited: { origin: { follows: 'heading.font-color' } } });
  });
});

describe('several places for one setting', () => {
  it('shows the one that counts and the lines of those that do not', () => {
    const setting = settingsOf('base:\n  font-size: 9\nbase_font_size: 10\nbase_font-size: 11\n').get('base.font-size');
    expect(setting).toMatchObject({ value: 11, definition: { line: 4 } });
    expect(lines(setting?.ineffective)).toEqual([2, 3]);
  });

  it('still shows a place in a block that is replaced as a whole', () => {
    const setting = settingsOf('base:\n  font-size: 9\nbase:\n  font-color: 112233\n').get('base.font-size');
    expect(setting).toMatchObject({ state: 'inherited', value: 12 });
    expect(lines(setting?.ineffective)).toEqual([2]);
  });

  it('names the more specific settings and the project options that win', () => {
    const settings = settingsOf('page:\n  size: A4\n  margin: 10\n  margin-inner: 20\nheading:\n  font-color: 112233\n  h2-font-color: 445566\n', {}, { 'pdf-page-size': 'Letter' });
    expect(settings.get('page.size')?.overriddenBy).toEqual([{ option: 'pdf-page-size', value: 'Letter' }]);
    expect(settings.get('page.margin')?.overriddenBy).toEqual([{ key: 'page.margin-inner', when: 'prepress' }]);
    expect(settings.get('heading.font-color')?.overriddenBy).toEqual([{ key: 'heading.h2-font-color', when: 'always' }]);
  });

  it('names no more specific one that is written without a value, as it follows', () => {
    const settings = settingsOf('heading:\n  font-color: 112233\n  h2-font-color: ~\n');
    expect(settings.get('heading.font-color')?.overriddenBy).toEqual([]);
    expect(settings.get('heading.h2-font-color')).toMatchObject({ value: '112233', origin: { follows: 'heading.font-color' } });
  });

  it('gives the size of all headings to the levels without one, and names the levels that have one', () => {
    const settings = settingsOf('heading:\n  font-size: 20\n  h1-font-size: 30\n');
    expect(settings.get('heading.h2-font-size')).toMatchObject({ value: 20, origin: { follows: 'heading.font-size' } });
    expect(settings.get('heading.font-size')?.overriddenBy).toEqual([{ key: 'heading.h1-font-size', when: 'always' }]);
    expect(readThemeSource('heading:\n  font-size: 20\n').unrecognised).toEqual([]);
  });
});

describe('values calculated from other values', () => {
  const TEXT = 'extends: default\nbase:\n  font-size: 20\nbrand: {size: $base-font-size * 2}\nheading:\n  h1-font-size: $brand-size + 1\n';

  it('are given with their result', () => {
    expect(settingsOf(TEXT).get('heading.h1-font-size')).toMatchObject({ value: 41, judgement: { state: 'calculated', result: 41 }, definition: { text: '$brand-size + 1' } });
  });

  it('are listed with the setting they come from', () => {
    expect(lines(settingsOf(TEXT).get('base.font-size')?.usedBy)).toEqual([4]);
  });

  it('are listed with the setting they come from under an older name of it', () => {
    const text = 'codespan:\n  font-size: 9\nbutton:\n  font-size: $literal_font_size\n';
    expect(lines(settingsOf(text).get('codespan.font-size')?.usedBy)).toEqual([4]);
    expect(settingsOf(text).get('button.font-size')).toMatchObject({ value: 9 });
  });

  it('are listed as already calculated when a parent has them, except those that this theme sets', () => {
    const { calculatedByParents } = settingsOf(TEXT).get('base.font-size') ?? {};
    expect(calculatedByParents).toContain('base_font_size_large');
    expect(calculatedByParents).toContain('heading_h2_font_size');
    expect(calculatedByParents).not.toContain('heading_h1_font_size');
  });

  it('give the result at their place in the file', () => {
    expect(settingsOf('a: 1\nbase:\n  font-size: $a\na: 2\n').get('base.font-size')).toMatchObject({ value: 2 });
    expect(settingsOf('a_b: 1\nbase:\n  font-size: $a-b\na-b: 2\n').get('base.font-size')).toMatchObject({ value: 1, judgement: { result: 1 } });
  });
});

describe('the fonts of a theme beside those it inherits', () => {
  const PARENT = { 'house.yml': 'extends: default\nfont:\n  catalog:\n    Brand: a.ttf\nbase:\n  font-family: Brand\n' };

  it.each([['a.ttf', true], ['b.ttf', false]])('are the same only with the same files: %s', (path, equal) => {
    expect(settingsOf(`extends: ./house.yml\nfont:\n  catalog:\n    Brand: ${path}\n`, PARENT).get('font.catalog')).toMatchObject({ state: 'defined', value: ['Brand'], equalsInherited: equal });
  });
});

describe('the fonts for missing characters', () => {
  const PARENT = { 'house.yml': 'extends: default-with-font-fallbacks\n' };

  it.each([
    ['are none for an empty list', 'font:\n  fallbacks: []\n'],
    ['are none for the flat name with an empty list', 'font-fallbacks: []\n'],
    ['are none for a value that is no list', 'font:\n  fallbacks: Brand\n'],
  ])('%s, whatever the parent has', (_name, own) => {
    const setting = settingsOf(`extends: ./house.yml\n${own}`, PARENT).get('font.fallbacks');
    expect(setting).toMatchObject({ value: [], origin: { theme: { path: MY } }, equalsInherited: false });
  });

  it('are those of the parent when this theme does not name any', () => {
    const setting = settingsOf('extends: ./house.yml\nfont:\n  catalog:\n    merge: true\n', PARENT).get('font.fallbacks');
    expect(setting).toMatchObject({ state: 'inherited', origin: { theme: { name: 'default-with-font-fallbacks' } } });
    expect(setting?.value).not.toEqual([]);
  });
});

describe('roles, admonitions and fonts', () => {
  it('gives each setting of a role that any theme has', () => {
    const settings = settingsOf('extends: ./a.yml\nrole:\n  My-role:\n    font-color: 112233\n', { 'a.yml': 'role:\n  other: {font-size: 9}\n' });
    expect(settings.get('role.My-role.font-color')).toMatchObject({ state: 'defined', family: 'My-role', value: '112233', fact: { key: 'role.<name>.font-color' } });
    expect(settings.get('role.other.font-size')).toMatchObject({ state: 'inherited', family: 'other', value: 9 });
    expect(settings.has('role.<name>.font-size')).toBe(false);
  });

  it('follows the general label of admonitions', () => {
    const settings = settingsOf('admonition:\n  label:\n    font-color: 112233\n    tip: {font-size: 9}\n    note: {font-color: ~}\n');
    expect(settings.get('admonition.label.note.font-color')).toMatchObject({ value: '112233', origin: { follows: 'admonition.label.font-color' } });
  });

  it.each([['{}', undefined], ['[]', undefined], ['~', 8], ['false', 8]])('takes an icon written as %s for one that is empty or for none', (written, size) => {
    const settings = settingsOf(`extends: ./a.yml\nadmonition_icon_tip: ${written}\n`, { 'a.yml': 'admonition:\n  icon:\n    tip: {size: 8}\n' });
    expect(settings.get('admonition.icon.tip.size')?.value).toBe(size);
  });

  it('drops what a parent says about an icon that this theme writes', () => {
    const settings = settingsOf('extends: ./a.yml\nadmonition:\n  icon:\n    tip: {size: 9}\n', { 'a.yml': 'admonition:\n  icon:\n    tip: {stroke-color: 112233, size: 8}\n    note: {size: 7}\n' });
    expect(settings.get('admonition.icon.tip.size')).toMatchObject({ value: 9 });
    expect(settings.get('admonition.icon.tip.stroke-color')?.value).toBeUndefined();
    expect(settings.get('admonition.icon.note.size')).toMatchObject({ value: 7 });
  });

  it('gives the fonts that can be used, and judges a name by them', () => {
    const settings = settingsOf('extends: default\nfont:\n  catalog:\n    merge: true\n    Brand: brand.ttf\n  fallbacks: [Brand]\nbase:\n  font-family: Brand\nheading:\n  font-family: Nowhere\n');
    expect(settings.get('font.catalog')).toMatchObject({ state: 'defined', value: expect.arrayContaining(['Noto Serif', 'Brand']), origin: { theme: { path: MY } } });
    expect(settings.get('font.fallbacks')).toMatchObject({ state: 'defined', value: ['Brand'] });
    expect(settings.get('base.font-family')?.judgement).toEqual({ state: 'accepted' });
    expect(settings.get('heading.font-family')?.judgement).toMatchObject({ state: 'not-accepted' });
    expect(settingsOf('extends: default').get('font.catalog')).toMatchObject({ state: 'inherited', origin: { theme: { name: 'default' } } });
  });

  it('gives the themes this one extends', () => {
    expect(settingsOf('extends: [default, base]').get('extends')).toMatchObject({ state: 'defined', value: ['default', 'base'] });
    expect(settingsOf('').get('extends')).toMatchObject({ state: 'inherited' });
  });

  it('leaves out names that the renderer does not read', () => {
    const settings = settingsOf('Page:\n  size: Letter\nRole:\n  x: {font-size: 9}\nbrand: 1\n');
    expect(settings.get('page.size')).toMatchObject({ state: 'inherited' });
    expect([...settings.keys()].filter((key) => /brand|role/i.test(key))).toEqual([]);
  });
});

describe('a theme that extends something that cannot be used', () => {
  const settings = settingsOf('extends: ./gone.yml\nbase:\n  font-size: 20\n  font-size-large: $base-font-size * 2\nheading:\n  h2-font-size: $brand-size\n');

  it('says that inherited values are unknown', () => {
    const setting = settings.get('page.size');
    expect(setting?.state).toBe('unknown');
    expect(setting).not.toHaveProperty('value');
  });

  it('gives what this theme says, as far as it needs no parent', () => {
    expect(settings.get('base.font-size')).toMatchObject({ state: 'defined', value: 20 });
    expect(settings.get('base.font-size')).not.toHaveProperty('inherited');
    expect(settings.get('base.font-size-large')).toMatchObject({ value: 40 });
    expect(settings.get('heading.h2-font-size')).not.toHaveProperty('value');
  });
});

const judged = (text: string, key: string) => settingsOf(`extends: default\n${text}`).get(key)?.judgement;

describe('a value that uses one set further down', () => {
  it('is judged by what the renderer has at that line', () => {
    expect(judged('heading:\n  h2-font-color: $brand-main\nbrand:\n  main: FF0000\n', 'heading.h2-font-color')).toEqual({ state: 'not-accepted', outcome: 'fails', setLater: 'brand.main' });
    expect(judged('heading:\n  h2-font-size: $brand-size * 2\nbrand:\n  size: 9\n', 'heading.h2-font-size')).toMatchObject({ state: 'not-accepted', setLater: 'brand.size' });
  });

  it('is fine when the other one comes first, or a parent has a value for it', () => {
    expect(judged('brand:\n  main: FF0000\nheading:\n  h2-font-color: $brand-main\n', 'heading.h2-font-color')).toEqual({ state: 'calculated', result: 'FF0000' });
    expect(judged('heading:\n  h2-font-size: $quote-font-size\nquote:\n  font-size: 40\n', 'heading.h2-font-size')).toMatchObject({ state: 'calculated' });
  });

  it('is judged by the value of before when a line further down sets it again', () => {
    const above = 'heading:\n  font-color: $base_font_color\nbase:\n  font-color: transparent\n';
    expect(judged(above, 'heading.font-color')).toEqual({ state: 'calculated', result: '333333' });
    const parent = { 'a.yml': 'brand:\n  main: bananas\n' };
    const text = 'extends: ./a.yml\nheading:\n  font-color: $brand-main\nbrand:\n  main: FF0000\n';
    const { judgement } = settingsOf(text, parent).get('heading.font-color') ?? {};
    expect(judgement).toMatchObject({ state: 'not-accepted' });
    expect(judgement).not.toHaveProperty('setLater');
  });

  it('is judged by the value of before when it calculates with itself', () => {
    expect(judged('base:\n  font-size: $base_font_size * 2\n', 'base.font-size')).toEqual({ state: 'calculated', result: 21 });
  });

  it('says nothing of an order when no line sets it', () => {
    const judgement = judged('heading:\n  h2-font-color: $brand-main\n', 'heading.h2-font-color');
    expect(judgement).toMatchObject({ state: 'not-accepted' });
    expect(judgement).not.toHaveProperty('setLater');
  });
});

describe('a theme at which the renderer stops', () => {
  it('still gives the values around the one it stops at', () => {
    const settings = settingsOf('extends: default\nbase:\n  font-color: [a, 0, 0]\n  font-size: 20\n');
    expect(settings.get('base.font-color')?.judgement).toMatchObject({ state: 'not-accepted', outcome: 'fails' });
    expect(settings.get('base.font-size')).toMatchObject({ value: 20, inherited: { value: 10.5 } });
    expect(settings.get('page.size')).toMatchObject({ state: 'inherited', value: 'A4' });
  });

  it('says that inherited values are unknown when it stops in a parent', () => {
    expect(settingsOf('extends: ./a.yml', { 'a.yml': 'base:\n  font-color: [a, 0, 0]\n' }).get('page.size')).toMatchObject({ state: 'unknown' });
  });
});

it('includes the settings of extensions', () => {
  const manifest = { id: 'x', displayName: 'X', description: '', targeting: '', sampleContent: '', themeKeys: [{ key: 'license-page.font-color', valueKind: 'colour', description: 'd' }] } as const;
  const facts = themeSettingFacts(extensionThemeSettings([{ manifest, origin: 'shipped', available: true }], ['x']));
  const text = 'license-page:\n  font-color: 112233\n';
  const chain = loadThemeChain({ path: MY, text, resolvePath: () => undefined, readTheme: () => undefined });
  expect(effectiveSettings({ source: readThemeSource(text, facts), chain, facts }).get('license-page.font-color')).toMatchObject({ state: 'defined', value: '112233' });
});

/** How long the settings of a theme with this many roles take, in milliseconds: the fastest of three. */
function timeForRoles(count: number): number {
  const text = `extends: default\nrole:\n${Array.from({ length: count }, (_, index) => `  r${index}:\n    font-color: 112233\n    font-size: 9\n`).join('')}`;
  const times = Array.from({ length: 3 }, () => {
    const started = performance.now();
    expect(settingsOf(text).get(`role.r${count - 1}.font-size`)).toMatchObject({ value: 9 });
    return performance.now() - started;
  });
  return Math.min(...times);
}

// Compared with itself and not with a clock, so a slow computer gives the same answer as a fast one.
it('takes eight times as long for eight times as many roles, and not the square of it', () => {
  timeForRoles(250);
  expectWithinBudget(timeForRoles(2000) / timeForRoles(250), 16);
}, 60_000);

describe('a list of fonts', () => {
  it.each(['font:\n  catalog: {}\n', 'font:\n  catalog:\n', 'font_catalog: ~\n'])('without fonts takes away the inherited ones: %j', (text) => {
    const settings = settingsOf(`extends: default\n${text}`);
    expect(settings.get('font.catalog')).toMatchObject({ state: 'defined', value: [], equalsInherited: false });
    expect(settingsOf(`extends: default\n${text}base:\n  font-family: Noto Serif\n`).get('base.font-family')?.judgement).toMatchObject({ state: 'not-accepted' });
  });

  it('that only adds, and adds nothing, leaves them', () => {
    const settings = settingsOf('extends: default\nfont:\n  catalog:\n    merge: true\n');
    expect(settings.get('font.catalog')?.value).toContain('Noto Serif');
  });
});

it('has the name that the renderer stores each setting under, with that of a role as written', () => {
  const settings = settingsOf('extends: default\nrole:\n  big-red:\n    font-size: 20\n');
  expect(settings.get('role.big-red.font-size')?.flat).toBe('role_big-red_font_size');
  expect(settings.get('base.font-size')?.flat).toBe('base_font_size');
});
