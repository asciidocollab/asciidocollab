import { renderHook } from '@testing-library/react';
import { themeSettingFacts } from '@asciidocollab/shared/theme';
import { useEffectiveTheme, type EffectiveThemeInput } from '@/components/theme-editor/use-effective-theme';

const INPUT: EffectiveThemeInput = { text: 'extends: default\npage:\n  size: A5\n', path: '/a-theme.yml', facts: themeSettingFacts(), isNeeded: true };
const start = () => renderHook((input: EffectiveThemeInput) => useEffectiveTheme(input), { initialProps: INPUT });

describe('the settings that the controls show', () => {
  it('are the same ones until something changes, so that what was said about them stays', () => {
    const { result, rerender } = start();
    const { settings } = result.current ?? {};
    rerender({ ...INPUT });
    expect(result.current?.settings).toBe(settings);
    rerender({ ...INPUT, text: INPUT.text.replace('A5', 'A3') });
    expect(result.current?.settings).not.toBe(settings);
    expect(result.current?.text).toContain('A3');
  });

  it('are those of the last text that could be read', () => {
    const { result, rerender } = start();
    const { settings } = result.current ?? {};
    rerender({ ...INPUT, text: `${INPUT.text}  : [` });
    expect(result.current?.problem).toBeDefined();
    expect(result.current?.settings).toBe(settings);
  });

  it('are not worked out while nothing shows them', () => {
    const { result, rerender } = start();
    rerender({ ...INPUT, isNeeded: false });
    expect(result.current).toBeUndefined();
  });
});
