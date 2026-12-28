import { effectiveSettings, readThemeSource } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { screenColour, themePalette } from '@/lib/theme-editing/theme-palette';

function paletteOf(text: string): readonly string[] {
  return themePalette(effectiveSettings({ source: readThemeSource(text), chain: projectThemeChain('a-theme.yml', text, {}) }));
}

describe('themePalette', () => {
  it('has the colours of the theme itself first, then those it takes over', () => {
    const palette = paletteOf('extends: default\nlink:\n  font-color: 1a4e8a\n');
    expect(palette[0]).toBe('1A4E8A');
    expect(palette).toContain('333333');
  });

  it('has each colour once, and only a few of them', () => {
    const palette = paletteOf('extends: default\nlink:\n  font-color: 1A4E8A\nheading:\n  font-color: "#1A4E8A"\n');
    expect(new Set(palette).size).toBe(palette.length);
    expect(palette.length).toBeLessThanOrEqual(12);
  });

  it('leaves out what is no colour of the screen', () => {
    expect(paletteOf('link:\n  font-color: bananas\npage:\n  background-color: transparent\n').every((colour) => /^[\dA-F]{6}$/.test(colour))).toBe(true);
  });
});

it.each([
  ['1A4E8A', '#1A4E8A'],
  [[0, 0, 100, 0], '#FFFF00'],
  ['transparent', undefined],
  [undefined, undefined],
])('paints %j as %s', (value, colour) => {
  expect(screenColour(value)).toBe(colour);
});
