import { fireEvent, render, screen } from '@testing-library/react';
import { effectiveSettings, readThemeSource, themeSettingFacts } from '@asciidocollab/shared/theme';
import { EqualValues } from '@/components/theme-editor/design/equal-values';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';

const TEXT = 'extends: default\nbase:\n  font-size: 10.5\n';

it('says why values stay when the file changed at the very moment in which they were to follow', () => {
  const source = readThemeSource(TEXT);
  const settings = effectiveSettings({ source, chain: projectThemeChain('my-theme.yml', TEXT, {}) });
  const setting = settings.get('base.font-size');
  if (setting === undefined) throw new Error('no setting');
  const announce = jest.fn();
  render(
    <EqualValues
      entries={[{ key: 'base.font-size', setting }]}
      design={{
        settings,
        currentSettings: () => settings,
        facts: themeSettingFacts(),
        source,
        theme: { families: [], fonts: new Set(), values: new Map(), path: 'my-theme.yml', basedOnThis: [], palette: [] },
        onEdit: () => ({ refused: { reason: 'unreadable' } }),
        disabledReason: null,
        onShowInYaml: jest.fn(),
        announce,
      }}
      parents="the default theme"
      isFolded={false}
      onFold={jest.fn()}
      onPreview={() => ({ changes: [], otherFonts: false, families: [], chain: { entries: [], broken: false } })}
    />,
  );
  fireEvent.click(screen.getByRole('checkbox'));
  fireEvent.click(screen.getByRole('button', { name: 'Let 1 follow' }));
  expect(screen.getByRole('alert')).toHaveTextContent(/has a mistake that must be corrected/);
  expect(announce).not.toHaveBeenCalled();
  // Another selection is another question.
  fireEvent.click(screen.getByRole('checkbox'));
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});
