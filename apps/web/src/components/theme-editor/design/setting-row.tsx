'use client';

import { useEffect, useRef, useState } from 'react';
import type { EffectiveSetting } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { familyOf } from '@/lib/theme-editing/setting-names';
import { limitTexts, originText } from '@/lib/theme-editing/setting-origin';
import { refusalText, settingName } from '@/lib/theme-editing/setting-text';
import { cn } from '@/lib/utilities';
import { SettingControl } from '../controls/setting-control';
import type { DesignTheme } from './design-theme';
import { Note } from './note';
import { OriginIcon } from './origin-icon';
import { SettingHelp } from './setting-help';
import { SettingMenu } from './setting-menu';

interface SettingRowProperties {
  /** The dotted name, with the name of its role or admonition in it. */
  settingKey: string;
  design: DesignTheme;
  /** Its name, where that needs more or less than usual. */
  label?: React.ReactNode;
  /** A button between the control and the menu. */
  action?: React.ReactNode;
  /** Set when the member was led to this setting, and another value each time. The row comes into view and shows itself. */
  marked?: symbol;
}

/**
 * One setting: where its value comes from, its name, its control and its menu, and under them what the
 * member should know about the value. In a narrow panel the control is under the name.
 *
 * @param props - The setting and its theme.
 * @returns The row, or nothing for a setting the theme does not have.
 */
export function SettingRow({ settingKey, design, label, action, marked }: SettingRowProperties): React.JSX.Element | null {
  const { settings, theme, onEdit, disabledReason, onShowInYaml, announce } = design;
  const setting = settings.get(settingKey);
  const row = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (marked === undefined) return;
    row.current?.scrollIntoView({ block: 'center' });
    const control = row.current?.querySelector('[data-control]');
    (control?.querySelector('input') ?? control?.querySelector('button'))?.focus({ preventScroll: true });
  }, [marked]);
  // It is about the setting as it was then. Any change of the file is a new state of affairs.
  const [refusal, setRefusal] = useState<{ readonly text: string; readonly about: EffectiveSetting }>();
  if (setting === undefined) return null;

  const { state, ineffective } = setting;
  const choose = (edit: ThemeEdit, outcome: string) => {
    const result = onEdit(edit);
    setRefusal('refused' in result ? { text: refusalText(result.refused, familyOf(setting.fact)), about: setting } : undefined);
    if ('done' in result) announce(`${settingName(setting)}: ${outcome}.`);
  };
  return (
    <div ref={row} data-setting={settingKey} className={cn('@container rounded-md px-3 py-1.5 hover:bg-muted/40', marked !== undefined && 'animate-row-flash')}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-2 items-start gap-y-1 @min-[330px]:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_auto]">
        {/* As high as one line of a control, so that they stand in line with the first one of a tall control. */}
        <div className="flex min-h-8 min-w-0 items-center gap-1.5">
          <OriginIcon origin={originText(setting, settings)} />
          <SettingHelp settingKey={settingKey} setting={setting} settings={settings} label={label ?? setting.fact.label} />
        </div>
        <div data-control className="order-3 col-span-2 min-w-0 @min-[330px]:order-none @min-[330px]:col-span-1">
          <SettingControl settingKey={settingKey} setting={setting} theme={theme} onEdit={onEdit} disabledReason={disabledReason} />
        </div>
        <span className="flex h-8 items-center">
          {action}
          <SettingMenu settingKey={settingKey} setting={setting} settings={settings} canChange={disabledReason === null} onChoose={choose} onShowInYaml={onShowInYaml} />
        </span>
      </div>
      {refusal?.about === setting && (
        <Note tone="warning" role="alert">
          {refusal.text}
        </Note>
      )}
      {limitTexts(setting, settings).map((text) => (
        <Note key={text}>{text}</Note>
      ))}
      {ineffective.map(({ line, text }) => (
        <Note key={line} tone="warning">
          Line {line} {state === 'defined' ? 'also sets this' : 'sets this'}
          {text.trim() === '' ? '' : `, to “${text.trim()}”`}, but a later part of the file replaces it.
          <Button size="compact" variant="ghost" onClick={() => onShowInYaml(line)}>
            Show line {line}
          </Button>
        </Note>
      ))}
    </div>
  );
}
