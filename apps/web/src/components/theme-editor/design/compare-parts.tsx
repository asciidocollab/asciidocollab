'use client';

import type { NamedSetting } from '@/lib/theme-editing/setting-lists';
import { originText } from '@/lib/theme-editing/setting-origin';
import { SettingControl } from '../controls/setting-control';
import type { DesignTheme } from './design-theme';
import { OriginIcon } from './origin-icon';
import { SettingRow } from './setting-row';

interface PartsProperties {
  /** The same setting of several parts. */
  entries: readonly NamedSetting[];
  design: DesignTheme;
}

/** A general setting for every part, under its own row. */
export function ComparedParts({ entries, design, general }: PartsProperties & { /** The dotted name of the general setting. */ general: string }): React.JSX.Element {
  return (
    <div data-compared-with={general} className="ml-4 border-l pl-1">
      {entries.map(({ key, setting }) => (
        <SettingRow key={key} settingKey={key} design={design} label={setting.fact.part} />
      ))}
    </div>
  );
}

/** A setting that each level has of its own, side by side for all of them, since no general one decides it. */
export function LevelsSideBySide({ entries, design }: PartsProperties): React.JSX.Element {
  const [{ setting: first }] = entries;
  return (
    <div role="group" data-levels="" aria-label={`${first.fact.label} of each level`} className="space-y-1 px-3 py-1.5">
      <h4 className="text-sm">{first.fact.label} of each level</h4>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2">
        {entries.map(({ key, setting }) => (
          <div key={key} data-setting={key} className="min-w-0 space-y-1">
            <span className="flex items-center gap-1 text-xs text-muted-foreground">
              <OriginIcon {...originText(setting, design.settings)} />
              {setting.fact.part}
            </span>
            <div data-control>
              <SettingControl settingKey={key} setting={setting} theme={design.theme} onEdit={design.onEdit} disabledReason={design.disabledReason} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
