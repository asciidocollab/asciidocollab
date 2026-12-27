import { findSetting, themeSettingFacts, type SettingFact } from '@asciidocollab/shared/theme';
import { acceptedText, nameProblemText, notAcceptedText, outcomeText, refusalText, settingName } from '@/lib/theme-editing/setting-text';

function setting(key: string): SettingFact {
  const found = findSetting(key);
  if (!found) throw new Error(`no setting ${key}`);
  return found.fact;
}

describe('what a setting accepts, in words', () => {
  it.each([
    ['base.font-color', 'a colour, such as 1A4E8A'],
    ['page.background-color', 'a colour, such as 1A4E8A, or transparent'],
    ['base.font-family', 'the name of a font of the theme'],
    ['base.font-size', 'a length, such as 12 or 0.5in'],
    ['image.width', 'a length, such as 12, 0.5in, 90% or 50vw'],
    ['base.line-height', 'a number'],
    ['page.layout', 'one of portrait or landscape'],
    ['page.margin', 'a length, such as 12 or 0.5in, or a list of up to 4 of them (top, right, bottom, left)'],
    ['code.border-width', 'a length, such as 12 or 0.5in, or a list of 2 or 4 of them (top, right, bottom, left)'],
    ['quotes', 'a list of 4 values (double open, double close, single open, single close)'],
    ['font.fallbacks', 'a list'],
    ['base.hyphens', 'true or false; or one of 32 words, such as en, en_us or en_uk'],
    ['cover.front.image', 'a picture, such as image:logo.png[]'],
    ['kbd.separator', 'text, in quotes if it is a number'],
  ])('describes %s', (key, text) => {
    expect(acceptedText(setting(key))).toBe(text);
  });

  it('names a few words of a long list', () => {
    expect(acceptedText(setting('page.size'))).toMatch(/^one of 50 words, such as A4, A5 or A3; or a list with width and height$/);
  });

  it('describes every setting of the renderer whose values are known', () => {
    expect(themeSettingFacts().filter((fact) => acceptedText(fact) === undefined).map(({ key }) => key)).toEqual(['font.catalog']);
  });
});

describe('what a wrong value does, in words', () => {
  it.each([
    [{ outcome: 'fails' }, 'With this value, the PDF cannot be made.'],
    [{ outcome: 'ignored', uses: 'A4' }, 'The PDF uses A4 instead.'],
    [{ outcome: 'ignored' }, 'The PDF ignores this value.'],
    [{ outcome: 'misrendered' }, 'The PDF comes out wrong because of it.'],
  ] as const)('explains %j', (consequence, text) => {
    expect(outcomeText({ state: 'not-accepted', ...consequence })).toBe(text);
  });

  it('says which documents a value stops, and which line to move', () => {
    const fact = setting('image.caption.max-width');
    expect(notAcceptedText(fact, '200', { state: 'not-accepted', outcome: 'fails', onlyWith: 'a floating image' })).toMatch(/a share, such as 90%.*With this value, the PDF of a document with a floating image cannot be made\.$/);
    expect(notAcceptedText(setting('link.font-color'), '$brand-main', { state: 'not-accepted', outcome: 'fails', setLater: 'brand.main' })).toBe(
      '“$brand-main” uses brand.main, which is set further down in this file. Move that above it. With this value, the PDF cannot be made.',
    );
  });

  it('gives no advice where it is not known what is accepted', () => {
    expect(notAcceptedText({ ...setting('base.font-size'), forms: [{ kind: 'unknown' }] }, 'x', { state: 'not-accepted', outcome: 'ignored' })).toBe(
      '“x” is not accepted here. The PDF ignores this value.',
    );
  });
});

it('explains why a name cannot be used, differently for each kind of problem', () => {
  const problems = (['in-theme', 'in-parent', 'underscore', 'hyphen', 'characters'] as const).map((problem) => nameProblemText('role', problem));
  expect(new Set(problems).size).toBe(5);
  expect(nameProblemText('admonition', 'characters')).toContain('underscores');
});

describe('the full name of a setting', () => {
  it.each([
    ['heading.h2-font-color', undefined, 'Headings, Level 2, colour'],
    ['base.font-size', undefined, 'Text, size'],
    ['role.warning.font-color', 'warning', 'Roles, warning, colour'],
  ])('of %s has its group and its part', (key, family, name) => {
    expect(settingName({ fact: setting(key), family })).toBe(name);
  });

  it('keeps the capitals of an abbreviation', () => {
    expect(settingName({ fact: { ...setting('base.font-size'), label: 'URL size' } })).toBe('Text, URL size');
  });
});

describe('why the file was not changed', () => {
  it('has words of its own for every reason', () => {
    const texts = [
      refusalText({ reason: 'read-only' }),
      refusalText({ reason: 'not-connected' }),
      refusalText({ reason: 'unreadable' }),
      refusalText({ reason: 'unknown-setting' }),
      refusalText({ reason: 'value' }),
      refusalText({ reason: 'icon' }),
      refusalText({ reason: 'parent-unknown' }),
      refusalText({ reason: 'other-changes' }),
      refusalText({ reason: 'name', problem: 'underscore' }),
      refusalText({ reason: 'name', problem: 'hyphen' }, 'admonition'),
    ];
    expect(new Set(texts).size).toBe(texts.length);
  });

  it('says what a value has become meanwhile', () => {
    expect(refusalText({ reason: 'changed', text: 'A5' })).toBe('This changed to A5 meanwhile.');
    expect(refusalText({ reason: 'changed', text: undefined })).toBe('This was reset meanwhile.');
  });

  it('names the lines to look at', () => {
    expect(refusalText({ reason: 'shared', line: 4 })).toContain('Line 4 ');
    expect(refusalText({ reason: 'used', lines: [7] })).toContain('in line 7.');
    expect(refusalText({ reason: 'set-later', lines: [7] })).toBe('The PDF calculates from the top down, and what this refers to is set further down, in line 7. Move this below it in the YAML.');
    expect(refusalText({ reason: 'font-used', lines: [7] })).toBe('A font of this theme is used in line 7. Choose another one there first.');
    expect(refusalText({ reason: 'used', lines: [7, 9, 12] })).toContain('in lines 7, 9 and 12.');
  });
});
