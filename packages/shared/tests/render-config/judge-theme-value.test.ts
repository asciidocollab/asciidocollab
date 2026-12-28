import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { parseThemeDocument } from '../../src/print-appearance/parse-theme';
import { judgeName, judgeValue, judgeWrittenValue, type JudgementContext } from '../../src/render-config/judge-theme-value';
import type { SettingFact } from '../../src/render-config/setting-fact';
import { findSetting } from '../../src/render-config/theme-catalogue';

function setting(key: string): SettingFact {
  const found = findSetting(key);
  if (!found) throw new Error(`no setting ${key}`);
  return found.fact;
}
const judge = (key: string, written: string, context?: JudgementContext) => judgeWrittenValue(setting(key), written, context);

/** A setting that takes only numbers from 0 to 5. */
const limited = (kind: 'number' | 'length'): SettingFact => ({
  ...setting('base.font-size'),
  forms: [kind === 'number' ? { kind, min: 0, max: 5 } : { kind, units: ['pt'], min: 0, max: 5 }],
});

describe('judging a value that stops only some documents, or none', () => {
  it.each(['200', '2in'])('knows that a floating image needs a caption width that is no plain length: %s', (written) => {
    expect(judge('image.caption.max-width', written)).toEqual({ state: 'not-accepted', outcome: 'fails', onlyWith: 'a floating image' });
  });

  it.each([
    ['table.border-color', '[0, 50, 100, 0]', 'misrendered'],
    ['table.border-color', '[red, red]', 'fails'],
    ['table.grid-color', '[red, red]', 'fails'],
    ['table.grid-color', '[0, 50]', 'misrendered'],
    ['table.grid-color', '[FF0000, 00FF00, 0000FF]', 'fails'],
    ['table.grid-color', '[FF0000, 00FF00, 0000FF, 123456]', 'misrendered'],
  ])('tells wrong colours from no PDF: %s: %s', (key, written, outcome) => {
    expect(judge(key, written)).toEqual({ state: 'not-accepted', outcome });
  });
});

describe('judging a value', () => {
  it.each([
    ['base.font-color', '333333'],
    ['base.font-color', '000000'],
    ['base.font-color', "'333333'"],
    ['base.font-color', '#333'],
    ['base.font-color', 'f00'],
    ['base.font-color', '0'],
    ['base.font-color', '[0, 0, 0, 50]'],
    ['base.font-color', "['10%', '0%', '0%', '50%']"],
    ['base.font-color', '[255, 128, 0]'],
    ['page.background-color', 'transparent'],
    ['base.font-size', '10.5'],
    ['base.font-size', '0.5in'],
    ['link.font-size', '1.2em'],
    ['link.font-size', '90%'],
    ['base.line-height', '1.4'],
    ['page.columns', '2'],
    ['page.size', 'A4'],
    ['page.size', 'letter'],
    ['page.size', '[200, 300]'],
    ['page.margin', '0.5in'],
    ['page.margin', '[0.5in, 1cm, 20]'],
    ['page.margin', '[1, 2, 3, 4, 5]'],
    ['code.border-width', '[1, 2]'],
    ['footer.vertical-align', '[top, -3]'],
    ['quotes', "['a', 'b', 'c', 'd']"],
    ['quotes', '[a, b]'],
    ['quotes', "[a, ~, '']"],
    ['quotes', '[]'],
    ['image.caption.max-width', 'fit-content(50%)'],
    ['image.caption.max-width', '50%'],
    ['table.caption.max-width', '200'],
    ['table.grid-color', '[0, 50, 100, 0]'],
    ['table.grid-color', '[255, 0, 0]'],
    ['table.grid-color', '[FF0000, transparent]'],
    ['table.border-color', '[FF0000, 00FF00, 0000FF, 123456]'],
    ['title-page', 'false'],
    ['base.hyphens', 'true'],
    ['base.hyphens', 'de'],
    ['base.hyphens', 'en_us'],
    ['base.hyphens', 'en-US'],
    ['base.hyphens', 'DE'],
    ['cover.front.image', 'image:cover.png[]'],
    ['admonition.icon.tip.name', 'fas-fire'],
    ['kbd.separator', "'+'"],
    ['kbd.separator', "'5'"],
    ['footer.recto.right.content', "'{page-number} costs $5'"],
    ['base.font-family', 'Anything'],
    ['prose.margin-bottom', ''],
    ['prose.margin-bottom', '~'],
  ])('accepts %s: %s', (key, written) => {
    expect(judge(key, written)).toEqual({ state: 'accepted' });
  });

  it.each([
    ['page.size', 'bananas', { outcome: 'ignored', uses: 'A4' }],
    ['base.font-color', 'green', { outcome: 'fails' }],
    ['base.font-color', '33333', { outcome: 'misrendered', uses: '033333' }],
    ['base.font-color', "'ff000080'", { outcome: 'misrendered', uses: 'FF0000' }],
    ['base.font-color', 'transparent', { outcome: 'fails' }],
    ['base.font-color', '[1, 2]', { outcome: 'fails' }],
    ['base.font-color', '[300, 0, 0]', { outcome: 'fails' }],
    ['base.font-color', '[a, 0, 0]', { outcome: 'fails' }],
    ['base.font-color', '#ff000080', { outcome: 'ignored' }],
    ['base.hyphens', 'xx', { outcome: 'fails' }],
    ['base.hyphens', 'EN', { outcome: 'fails' }],
    ['base.hyphens', 'sk', { outcome: 'fails' }],
    ['abstract.first-line.font-style', 'bold_italic', { outcome: 'ignored' }],
    ['base.font-size', "'17'", { outcome: 'fails' }],
    ['base.font-size', '17 pt', { outcome: 'fails' }],
    ['base.font-size', '2em', { outcome: 'fails' }],
    ['base.font-size', '[10, 12]', { outcome: 'fails' }],
    ['base.font-size', '-$base-font-color', { outcome: 'fails' }],
    ['base.font-style', 'normal_italic', { outcome: 'fails' }],
    ['base.font-style', 'true', { outcome: 'fails' }],
    ['base.line-height', 'wide', { outcome: 'fails' }],
    ['page.margin', '[]', { outcome: 'misrendered' }],
    ['code.border-width', '[1]', { outcome: 'fails' }],
    ['code.border-width', 'big', { outcome: 'misrendered' }],
    ['kbd.separator', '5', { outcome: 'fails', onlyWith: 'a combination of keys' }],
    ['kbd.separator', 'true', { outcome: 'fails', onlyWith: 'a combination of keys' }],
    ['kbd.separator', 'false', { outcome: 'ignored' }],
    ['title-page.authors.delimiter', '5', { outcome: 'fails', onlyWith: 'authors on the title page' }],
    ['title-page.revision.delimiter', '5', { outcome: 'fails', onlyWith: 'a version or a date on the title page' }],
    ['title-page.authors.content-name-only', '5', { outcome: 'fails', onlyWith: 'an author without an address on the title page' }],
    ['title-page.authors.content-with-email', '5', { outcome: 'fails', onlyWith: 'an author with an email address on the title page' }],
    ['title-page.authors.content-with-url', '5', { outcome: 'fails', onlyWith: 'an author with a web address on the title page' }],
    ['title-page.authors.content-name-only', '[a, b]', { outcome: 'misrendered' }],
    ['conum.glyphs', '5', { outcome: 'fails' }],
    ['conum.glyphs', 'false', { outcome: 'ignored' }],
    ['base.hyphens', "'true'", { outcome: 'fails' }],
    ['quotes', 'a', { outcome: 'ignored' }],
    ['quotes', '[a, b, c, d, e]', { outcome: 'ignored' }],
    ['page.size', '[200]', { outcome: 'misrendered' }],
    ['page.size', '[wide, 200]', { outcome: 'ignored', uses: 'A4' }],
    ['base.text-align', 'false', { outcome: 'ignored' }],
    ['toc.font-style', 'false', { outcome: 'fails' }],
    ['base.font-color', 'false', { outcome: 'fails' }],
    ['code.border-style', 'wavy', { outcome: 'ignored', uses: 'solid' }],
    ['code.border-style', '5', { outcome: 'fails' }],
    ['link.font-size', 'big', { outcome: 'misrendered' }],
    ['link.font-size', 'true', { outcome: 'fails' }],
    ['link.font-size', '[]', { outcome: 'fails' }],
    ['section.indent', '[5]', { outcome: 'fails' }],
    ['section.indent', '[big, 5]', { outcome: 'ignored', uses: '0' }],
    ['header.vertical-align', '[big, 5]', { outcome: 'misrendered' }],
    ['header.vertical-align', '[5, 5]', { outcome: 'fails' }],
    ['table.border-color', '[]', { outcome: 'fails' }],
    ['table.border-color', '5', { outcome: 'misrendered', uses: '000005' }],
    ['page.background-image', '5', { outcome: 'fails' }],
    ['admonition.icon.tip.name', '[a]', { outcome: 'fails' }],
    ['title-page.authors.content-name-only', '[5]', { outcome: 'fails', onlyWith: 'an author without an address on the title page' }],
    ['base.font-size', '[1, 2', { outcome: 'fails' }],
  ])('does not accept %s: %s', (key, written, consequence) => {
    const known = { values: new Map<string, unknown>([['base_font_color', undefined]]) };
    expect(judge(key, written, written.includes('$') ? known : undefined)).toEqual({ state: 'not-accepted', ...consequence });
  });

  it('knows the fonts of the theme, when it is told them, and those every PDF reader has', () => {
    const fonts = new Set(['Noto Serif']);
    expect(judge('base.font-family', 'Noto Serif', { fonts }).state).toBe('accepted');
    expect(judge('base.font-family', 'Helvetica', { fonts }).state).toBe('accepted');
    expect(judge('base.font-family', 'Comic Sans', { fonts })).toEqual({ state: 'not-accepted', outcome: 'fails' });
  });

  it('works out arithmetic, and judges the result', () => {
    expect(judge('base.font-size', '10 * 1.2')).toEqual({ state: 'calculated', result: 12 });
    expect(judge('page.margin', '[round(10.4), 2]')).toEqual({ state: 'calculated', result: [10, 2] });
    expect(judge('base.font-size', '10 * wide').state).toBe('not-accepted');
  });

  it('judges a reference only when its value is known', () => {
    expect(judge('heading.font-color', '$base-font-color')).toEqual({ state: 'calculated' });
    const values = new Map<string, unknown>([['base_font_color', '333333'], ['base_font_size', 10]]);
    expect(judge('heading.font-color', '$base-font-color', { values })).toEqual({ state: 'calculated', result: '333333' });
    expect(judge('link.font-size', '$base-font-size * 2', { values })).toEqual({ state: 'calculated', result: 20 });
    expect(judge('heading.font-color', '$nothing', { values })).toEqual({ state: 'not-accepted', outcome: 'fails' });
  });

  it('does not judge what it does not know', () => {
    expect(judgeValue({ ...setting('base.font-size'), forms: [{ kind: 'unknown' }] }, 'anything')).toEqual({ state: 'not-judged' });
    expect(judge('font.catalog', '5')).toEqual({ state: 'not-judged' });
  });

  it('keeps to the limits of a setting that has them', () => {
    for (const kind of ['number', 'length'] as const) expect([-1, 0, 5, 6].map((value) => judgeValue(limited(kind), value).state)).toEqual(['not-accepted', 'accepted', 'accepted', 'not-accepted']);
  });
});

const REPOSITORY = path.join(__dirname, '../../../..');

/** Every theme of the project's own files. */
function themesOf(directory: string): readonly string[] {
  return readdirSync(directory, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('theme.yml') && !file.includes('node_modules') && !file.includes('.next'))
    .map((file) => path.join(directory, file));
}

describe('the themes of the repository', () => {
  const themes = ['apps/api/data', 'apps/web/e2e', 'site/video'].flatMap((directory) => themesOf(path.join(REPOSITORY, directory)));

  it('are found', () => {
    expect(themes.length).toBeGreaterThan(15);
  });

  it.each(themes.map((file) => path.relative(REPOSITORY, file)))('have no value that is called wrong: %s', (file) => {
    const parsed = parseThemeDocument(readFileSync(path.join(REPOSITORY, file), 'utf8'));
    if (!parsed.ok) throw new Error(parsed.failure.message);
    const wrong = parsed.theme.entries.filter(({ key, value }) => {
      const found = findSetting(key);
      return found && judgeValue(found.fact, value).state === 'not-accepted';
    });
    expect(wrong).toEqual([]);
  });
});

describe('judging a name', () => {
  it.each([
    ['role', 'warning'],
    ['role', 'my-role2'],
    ['admonition', 'my_type'],
    ['font', 'Noto Serif'],
  ] as const)('allows the %s %s', (family, name) => {
    expect(judgeName(family, name)).toBeUndefined();
  });

  it.each([
    ['role', 'my_role', 'underscore'],
    ['admonition', 'my-type', 'hyphen'],
    ['role', '2nd', 'characters'],
    ['role', 'my role', 'characters'],
    ['role', '', 'characters'],
    ['role', '__proto__', 'characters'],
    ['role', 'a: b\nc', 'characters'],
    ['admonition', 'é', 'characters'],
    ['font', 'a#b', 'characters'],
    ['role', 'a'.repeat(65), 'characters'],
  ] as const)('refuses the %s %j', (family, name, problem) => {
    expect(judgeName(family, name)).toBe(problem);
  });

  it('refuses one that exists, also when only capitals differ', () => {
    const taken = { theme: ['warn'], parents: ['lead'] };
    expect(judgeName('role', 'Warn', taken)).toBe('in-theme');
    expect(judgeName('role', 'LEAD', taken)).toBe('in-parent');
    expect(judgeName('role', 'other', taken)).toBeUndefined();
  });
});

describe('judging an empty value', () => {
  it('is the same as none, except where the export calculates with it', () => {
    expect(judge('codespan.font-color', '~')).toMatchObject({ state: 'accepted' });
    expect(judge('base.font-size', '~')).toMatchObject({ state: 'not-accepted', outcome: 'fails', onlyWith: 'a table that has AsciiDoc cells' });
  });
});
