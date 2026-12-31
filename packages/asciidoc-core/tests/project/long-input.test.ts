/**
 * The API reads whole project files with these functions, so what they do for a line may not grow with the file.
 * The tests count that work, as a time would depend on the machine.
 */
import { ownAttributes } from './project';
import { titlesOf } from '../reader/reading';
import { NORMAL_SUBSTITUTIONS, resolveSubstitutions } from '../../src/reader/substitutions';

afterEach(() => jest.restoreAllMocks());

/** The texts that a pattern is tried on while something runs. */
function textsTried(run: () => void): string[] {
  const tried: string[] = [];
  const { exec } = RegExp.prototype;
  jest.spyOn(RegExp.prototype, 'exec').mockImplementation(function (this: RegExp, text: string) {
    tried.push(text);
    return Reflect.apply(exec, this, [text]);
  });
  run();
  jest.restoreAllMocks();
  return tried;
}

describe('a long list of substitutions', () => {
  test.each([['normal', NORMAL_SUBSTITUTIONS], ['+quotes', NORMAL_SUBSTITUTIONS], ['quotes+', ['quotes', ...NORMAL_SUBSTITUTIONS.filter((step) => step !== 'quotes')]]])('of %s names each step once at any time', (name, steps) => {
    let longest = 0;
    const { Set: PlainSet } = globalThis;
    jest.spyOn(globalThis, 'Set').mockImplementation((values) => {
      const all = [...(values ?? [])];
      longest = Math.max(longest, all.length);
      return new PlainSet(all);
    });
    const resolved = resolveSubstitutions(Array.from({ length: 200 }, () => name).join(','), NORMAL_SUBSTITUTIONS);
    jest.restoreAllMocks();
    expect(resolved).toEqual(steps);
    expect(longest).toBeLessThanOrEqual(2 * NORMAL_SUBSTITUTIONS.length);
  });
});

test('the kind of the document is not looked for in the whole text at every abstract', () => {
  const text = `= Doc\n:doctype: book\n\n${'[abstract]\n=== Short\n\n'.repeat(50)}`;
  expect(textsTried(() => {
    expect(titlesOf(text)).toHaveLength(51);
  }).filter((tried) => tried === text)).toHaveLength(0);
});

test('a value over many lines is not read again from its start at every line', () => {
  const text = `:a: b \\\n${'cc \\\n'.repeat(200)}d`;
  let value: ReadonlyMap<string, string> = new Map();
  const tried = textsTried(() => {
    value = ownAttributes(text);
  });
  expect(value).toEqual(new Map([['a', `b ${'cc '.repeat(200)}d`]]));
  // Only what refers to the value once it is whole.
  expect(tried.filter((part) => part !== text && part.length > 100).length).toBeLessThan(5);
});
