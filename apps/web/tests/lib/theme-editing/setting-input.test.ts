import { findSetting, readThemeSource, type SettingFact, type ValueForm } from '@asciidocollab/shared/theme';
import { amountOf, chosenOption, inputProblem, inputShape, steppedText, textOf, typedValue, usedText } from '@/lib/theme-editing/setting-input';

function setting(key: string): SettingFact {
  const found = findSetting(key);
  if (found === undefined) throw new Error(`no setting ${key}`);
  return found.fact;
}

/** What a value in a file is read as. */
const definitionValue = (text: string): unknown => readThemeSource(`x: ${text}\n`).definitions[0].value;
const formsOf = (key: string): readonly ValueForm[] => setting(key).forms;

describe('what is meant by what is typed', () => {
  it.each([
    ['base.font-color', '#1a4e8a', '1a4e8a'],
    ['base.font-color', "'000000'", '000000'],
    ['base.font-color', ' fff ', 'fff'],
    ['base.font-color', '[0, 100, 100, 0]', [0, 100, 100, 0]],
    ['base.font-color', '$heading-font-color', '$heading-font-color'],
    ['base.font-color', 'none', 'none'],
    ['page.background-color', 'NONE', 'transparent'],
    ['base.font-size', '12', 12],
    ['base.font-size', '12.0', 12],
    ['base.line-height', '1.0', 1],
    ['base.font-size', '10,5', 10.5],
    ['base.font-size', '1,5 in', '1.5 in'],
    ['base.font-size', '0,125 in', '0.125 in'],
    ['base.font-size', '1,2345', 1.2345],
    ['base.font-size', '1,000', '1,000'],
    ['base.font-size', '-12,500pt', '-12,500pt'],
    ['base.font-size', '010', 10],
    ['base.font-size', '0', 0],
    ['base.font-size', '-0,5', -0.5],
    ['page.margin', '[1, 2]', [1, 2]],
    ['base.font-size', '0.5in', '0.5in'],
    ['base.font-size', 'a: b', 'a: b'],
    ['base.font-size', '{a: 1}', '{a: 1}'],
    ['base.font-size', '~', '~'],
    ['base.font-size', '"', '"'],
    ['base.font-size', '  ', undefined],
    ['kbd.separator', ' + ', ' + '],
    ['kbd.separator', '', ''],
    ['font.fallbacks', '[Noto Serif, M+ 1mn]', ['Noto Serif', 'M+ 1mn']],
    ['extends', 'default', 'default'],
  ])('%s: %j', (key, text, value) => {
    expect(typedValue(formsOf(key), text)).toEqual(value);
  });
});

it('does not accept a number that can be read in two ways', () => {
  for (const key of ['base.font-size', 'base.line-height', 'image.width']) {
    for (const text of ['1,000', '1,125']) expect(inputProblem(setting(key), typedValue(formsOf(key), text) ?? '', {})).toContain(`“${text}”`);
  }
});

describe('the text of a value', () => {
  it.each([
    [undefined, '', ''],
    [null, '', ''],
    [48.238_999, '48.238999', '48.24'],
    [['1in', 2.005, null], '[1in, 2.005, ]', '[1in, 2.01, ]'],
    [true, 'true', 'true'],
    [definitionValue('10.0'), '10', '10'],
    [definitionValue('[10.0, 1.0]'), '[10, 1]', '[10, 1]'],
    [{ a: 1 }, '', ''],
  ])('%j has every digit where it is written, and is rounded where it is only used', (value, written, used) => {
    expect(textOf(value)).toBe(written);
    expect(usedText(value)).toBe(used);
  });
});

function chosen(key: string, text: string) {
  const forms = formsOf(key);
  return chosenOption(forms, inputShape(key, forms).options, text);
}

describe('the option a value means', () => {
  it('is found in the spellings the renderer accepts', () => {
    expect(chosen('page.size', 'letter')).toBe('LETTER');
    expect(chosen('base.hyphens', 'EN-US')).toBe('en_us');
    expect(chosen('base.hyphens', 'true')).toBe('true');
  });

  it('is none for another spelling', () => {
    expect(chosen('base.text-align', 'Center')).toBeUndefined();
    expect(chosen('base.hyphens', 'EN')).toBeUndefined();
    expect(chosen('base.font-size', '12')).toBeUndefined();
  });
});

describe('a step', () => {
  const length: ValueForm = { kind: 'length', units: [] };

  it.each([
    ['12', 1, length, '12.5'],
    ['12pt', -1, length, '11.5pt'],
    ['0.5in', 1, length, '0.6in'],
    ['1.2EM', 1, length, '1.3EM'],
    ['90%', 10, length, '100%'],
    ['', 1, length, '0.5'],
    ['0.2', -1, length, '0'],
    ['-3', -1, length, '-3.5'],
    ['1.15', 1, { kind: 'number' }, '1.2'],
    ['2', 1, { kind: 'number', whole: true }, '3'],
    ['0.125in', 1, length, '0.225in'],
    ['0.125in', -1, length, '0.025in'],
    ['12.0625', 1, length, '12.5625'],
    ['bananas', 1, length, undefined],
    ['$base-font-size', 1, length, undefined],
  ] as const)('from %j by %d', (text, by, form, next) => {
    expect(steppedText(text, by, form)).toBe(next);
  });

  it('reads the number and the unit of a size', () => {
    expect(amountOf(' .5 in ')).toEqual({ number: 0.5, unit: 'in' });
  });
});

it('says why a value cannot be used, with a reference checked against the theme', () => {
  const context = { fonts: new Set(['Noto Serif']), values: new Map([['base_font_size', 10]]) };
  expect(inputProblem(setting('heading.h1-font-size'), '$base-font-size * 2', context)).toBeUndefined();
  expect(inputProblem(setting('heading.h1-font-size'), '$nothing', context)).toContain('“$nothing” is not accepted here.');
  expect(inputProblem(setting('base.font-family'), 'Papyrus', context)).toContain('“Papyrus” is not accepted here.');
});
