'use client';

import { Fragment } from 'react';
import { ChevronDown, ChevronRight, ListTree } from 'lucide-react';
import { groupBy } from '@asciidocollab/shared';
import type { SettingGroup as Group } from '@asciidocollab/shared/theme';
import { Button, IconButton } from '@/components/ui/button';
import { partsFollowing, type NamedSetting } from '@/lib/theme-editing/setting-lists';
import { settingName } from '@/lib/theme-editing/setting-text';
import { ComparedParts } from './compare-parts';
import type { DesignTheme } from './design-theme';
import { SettingRow } from './setting-row';
import { toggled, type DesignState } from './use-design-state';

/** What rows of settings are drawn from. */
export interface RowsProperties {
  /** The settings to show. */
  entries: readonly NamedSetting[];
  /** All settings of the group, for those that follow one of the rows. */
  all: readonly NamedSetting[];
  /** The open theme and what changes it. */
  design: DesignTheme;
  /** What the member has opened and chosen. */
  state: DesignState;
}

/** Rows of settings, each with its other parts below it when the member compares them. */
export function SettingRows({ entries, all, design, state }: RowsProperties): React.JSX.Element[] {
  return entries.map((entry) => {
    const { key, setting } = entry;
    const following = partsFollowing(entry, all);
    const isCompared = following.length > 0 && state.compared.has(key);
    return (
      <Fragment key={key}>
        <SettingRow
          settingKey={key}
          design={design}
          marked={state.marked?.key === key ? state.marked.at : undefined}
          action={
            following.length > 0 && (
              <IconButton
                size="compact"
                variant="ghost"
                pressed={isCompared}
                label={`Compare ${settingName(setting)}`}
                tooltip={isCompared ? 'Show only the general value' : 'Compare all parts'}
                icon={<ListTree />}
                onClick={() => state.choose((now) => ({ compared: toggled(now.compared, key) }))}
              />
            )
          }
        />
        {isCompared && <ComparedParts general={key} entries={following} design={design} />}
      </Fragment>
    );
  });
}

/** Settings under small headings, such as the name of the extension that they belong to. */
export function Sections({ entries, isMore = false, ...rows }: RowsProperties & { isMore?: boolean }): React.JSX.Element[] {
  return [...groupBy(entries, ({ setting }) => setting.fact.section)].map(([section, found]) => (
    <div key={section} data-more={isMore ? true : undefined} role="group" aria-label={section}>
      <h4 className="px-3 pb-0.5 pt-2 text-xs font-medium text-muted-foreground">{section}</h4>
      <SettingRows entries={found} {...rows} />
    </div>
  ));
}

/** The less common settings, under small headings. */
export function MoreSettings({ entries, all, design, state, group }: RowsProperties & { group: Group }): React.JSX.Element | null {
  const isOpen = state.more.has(group.id);
  if (entries.length === 0) return null;
  return (
    <>
      <div className="px-2">
        <Button size="compact" variant="ghost" aria-expanded={isOpen} icon={isOpen ? <ChevronDown /> : <ChevronRight />} onClick={() => state.choose((now) => ({ more: toggled(now.more, group.id) }))}>
          {isOpen ? 'Fewer settings' : `More settings (${entries.length})`}
        </Button>
      </div>
      {isOpen && <Sections entries={entries} all={all} design={design} state={state} isMore />}
    </>
  );
}
