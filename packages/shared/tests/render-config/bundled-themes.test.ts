import { parse } from 'yaml';
import { BUNDLED_THEMES, DEFAULT_THEME_YAML } from '../../src/render-config/bundled-themes.generated';

/** The themes one theme is based on, which the renderer allows as a name or as a list. */
function parentsOf(text: string): readonly string[] {
  const { extends: parents }: { extends?: string | readonly string[] } = parse(text);
  return parents === undefined ? [] : [parents].flat().map((name) => name.replace(/ !important$/, ''));
}

describe('the themes that come with the renderer', () => {
  it('has all nine', () => {
    expect([...BUNDLED_THEMES.keys()]).toEqual([
      'base',
      'default',
      'default-for-print',
      'default-for-print-with-fallback-font',
      'default-for-print-with-font-fallbacks',
      'default-sans',
      'default-sans-with-font-fallbacks',
      'default-with-fallback-font',
      'default-with-font-fallbacks',
    ]);
  });

  it('has every theme that one of them is based on', () => {
    const parents = [...BUNDLED_THEMES.values()].flatMap((text) => parentsOf(text));
    expect(parents.length).toBeGreaterThan(5);
    expect(parents.filter((name) => !BUNDLED_THEMES.has(name))).toEqual([]);
  });

  it('gives the default theme under its name', () => {
    expect(BUNDLED_THEMES.get('default')).toBe(DEFAULT_THEME_YAML);
  });

  it('has no theme for a name every object knows', () => {
    expect(BUNDLED_THEMES.get('constructor')).toBeUndefined();
  });
});
