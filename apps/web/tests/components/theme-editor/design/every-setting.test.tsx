import { fireEvent, render, screen, within } from '@testing-library/react';
import { effectiveSettings, readThemeSource, SETTING_GROUPS, themeSettingFacts } from '@asciidocollab/shared/theme';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { settingGroups, settingSearch } from '@/lib/theme-editing/setting-lists';
import { EditableDesign } from '../../../helpers/editable-design';

// They draw many settings at once, which takes several seconds on the shared computers of CI.
jest.setTimeout(60_000);

const BASED = 'extends: default\n';
const facts = themeSettingFacts();
/** Every setting that the completion in the YAML offers. Those of a chosen name are looked for under one that is there. */
const wanted = facts
  .filter(({ key }) => key !== 'extends')
  .map((fact) => ({ fact, key: fact.key.replace('<name>', fact.group === 'roles' ? 'big' : 'caution') }));
const wantedIn = (group: string) => wanted.filter(({ fact }) => fact.group === group).map(({ key }) => key).toSorted();

function buttonsOf(region: HTMLElement, name: string): HTMLElement[] {
  const choice = within(region).queryByRole('group', { name });
  return choice === null ? [] : within(choice).getAllByRole('button');
}

/** Open every part and side of a group, and get its rows with whether something in them can be used. */
function rowsOf(label: string): Map<string, boolean> {
  const region = screen.getByRole('region', { name: label });
  const rows = new Map<string, boolean>();
  const collect = () => {
    const more = within(region).queryByRole('button', { name: /^More settings/ });
    if (more !== null) fireEvent.click(more);
    for (const row of region.querySelectorAll<HTMLElement>('[data-setting]')) {
      const control = row.querySelector('[data-control] :is(input, button, textarea):not([aria-disabled="true"], [disabled], [readonly])');
      rows.set(row.dataset.setting ?? '', control !== null);
    }
  };
  collect();
  for (const part of buttonsOf(region, `${label}: which part`)) {
    fireEvent.click(part);
    collect();
    for (const side of buttonsOf(region, `${label}: which pages`)) {
      fireEvent.click(side);
      collect();
    }
  }
  return rows;
}

describe('every setting that the YAML view completes', () => {
  it.each(SETTING_GROUPS.filter(({ id }) => wantedIn(id).length > 0).map(({ id, label }) => [label, id] as const))('is in the group “%s” of the Design view with a control', (label, id) => {
    render(<EditableDesign start={BASED} />);
    fireEvent.click(screen.getByRole('button', { name: 'All settings' }));
    const rows = rowsOf(label);
    expect([...rows.keys()].toSorted()).toEqual(wantedIn(id));
    // The list of fonts grows by choosing one in the settings that take a font.
    expect([...rows].filter(([key, isUsable]) => !isUsable && key !== 'font.catalog')).toEqual([]);
  });

  it('is found by its name in the file and by what the Design view calls it', () => {
    const chain = projectThemeChain('my-theme.yml', BASED, {});
    const settings = effectiveSettings({ source: readThemeSource(BASED), chain, facts });
    const entries = settingGroups(settings).flatMap((group) => group.entries);
    const isFound = (query: string, key: string) => {
      const isMeant = settingSearch(query);
      return entries.some((entry) => entry.key === key && isMeant(entry));
    };
    const labels = new Map(SETTING_GROUPS.map(({ id, label }) => [id, label]));
    const lost = [...settings].filter(([key, { fact, family }]) => {
      const place = [labels.get(fact.group), fact.part, fact.side, family, fact.label].filter((name) => name !== undefined).join(' ');
      return key !== 'extends' && !(isFound(key, key) && isFound(place, key));
    });
    expect(lost.map(([key]) => key)).toEqual([]);
  });
});
