import { effectiveSettings, readThemeSource, themeSettingFacts } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { themeSeedContent } from '@/lib/pdf/theme-seed';
import { applyTextEdits } from '@/lib/theme-editing/theme-text';
import { planThemeEdit } from '@/lib/theme-editing/plan-theme-edit';

const seed = themeSeedContent();

describe('a new theme file', () => {
  it('says what it is based on, and sets nothing', () => {
    const source = readThemeSource(seed);
    expect(source.parents).toEqual(['default']);
    const settings = effectiveSettings({ source, chain: projectThemeChain('a-theme.yml', seed, {}), facts: themeSettingFacts() });
    expect([...settings.values()].filter(({ fact, state }) => fact.key !== 'extends' && state !== 'inherited')).toEqual([]);
  });

  it('has only the setting beside its opening lines after the first change', () => {
    const plan = planThemeEdit(seed, { kind: 'set-value', key: 'base.font-size', value: 12 });
    if ('refused' in plan) throw new Error(plan.refused.reason);
    expect(applyTextEdits(seed, plan.edits)).toBe(`${seed}base:\n  font-size: 12\n`);
  });
});
