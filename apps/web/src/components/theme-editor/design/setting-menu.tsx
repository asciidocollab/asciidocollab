'use client';

import { memo } from 'react';
import { MoreHorizontal } from 'lucide-react';
import type { EffectiveSetting } from '@asciidocollab/shared/theme';
import { IconButton } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import type { ThemeEdit } from '@/lib/theme-editing/plan-theme-edit';
import { originText, sourceText, valueLabel, type Settings } from '@/lib/theme-editing/setting-origin';
import { settingName } from '@/lib/theme-editing/setting-text';
import type { ThemeValue } from '@/lib/theme-editing/theme-value-text';
import { themeValueOf } from '@/lib/theme-editing/value-parts';

/** A choice about where the value of a setting comes from. */
interface OriginChoice {
  readonly title: string;
  /** Says what the title means. */
  readonly detail: string;
  readonly edit: ThemeEdit;
  /** What it comes to, for assistive technology. */
  readonly outcome: string;
}

/** The digits that a value is written with when it was calculated. More make no difference on a page. */
const WRITTEN_DIGITS = 4;

function rounded(value: ThemeValue): ThemeValue {
  if (typeof value === 'object' && value !== null) return value.map((part) => rounded(part));
  return typeof value === 'number' ? Number(value.toFixed(WRITTEN_DIGITS)) : value;
}

/**
 * Work out what a member can choose about the origin of a value.
 *
 * @param settingKey - The dotted name of the setting.
 * @param setting - What is known about it.
 * @param settings - The whole theme, for the names of the settings that this one follows.
 * @returns The one choice there is, or undefined for a setting without a value.
 */
export function originChoice(settingKey: string, setting: EffectiveSetting, settings: Settings): OriginChoice | undefined {
  const { kind } = originText(setting, settings);
  const { inherited, value, state } = setting;
  const reset: ThemeEdit = { kind: 'reset', keys: [settingKey] };
  if (state === 'defined' && inherited !== undefined) {
    const label = valueLabel(settingKey, setting, inherited.value);
    const source = sourceText(setting, inherited.origin, settings);
    const outcome = source === undefined ? `Now ${label}` : `Now ${label}, the value of ${source}`;
    if (kind === 'equal') return { title: `Use the value of ${source}`, detail: 'Follows that value whenever it changes', edit: reset, outcome };
    return { title: `Reset to default (${label})`, detail: source === undefined ? 'What the PDF has when no theme sets it' : `The value of ${source}`, edit: reset, outcome };
  }
  if (kind === 'unused') return { title: 'Remove from this theme', detail: 'It has no effect at present', edit: reset, outcome: 'No longer in this theme' };
  const known = themeValueOf(value);
  // Its names alone declare no fonts.
  if (settingKey === 'font.catalog' || state !== 'inherited' || known === undefined) return undefined;
  const label = valueLabel(settingKey, setting, value);
  const source = sourceText(setting, setting.origin, settings);
  return {
    title: `Always use ${label} in this theme`,
    detail: source === undefined ? 'Whatever other themes say' : `Even if ${source} changes`,
    edit: { kind: 'set-value', key: settingKey, value: rounded(known) },
    outcome: `Always ${label} in this theme`,
  };
}

/** Settings of a role that do nothing without a value. */
const NOTHING_TO_TAKE_AWAY: ReadonlySet<string> = new Set(['role.<name>.text-align']);

/**
 * The choice that takes a value away from the text that has a role, such as the colour of code in a heading.
 *
 * @param settingKey - The dotted name of the setting.
 * @param setting - What is known about it.
 * @returns The choice, or undefined where it is made already or does nothing.
 */
export function noValueChoice(settingKey: string, setting: EffectiveSetting): OriginChoice | undefined {
  const { fact, value } = setting;
  if (!fact.key.startsWith('role.') || NOTHING_TO_TAKE_AWAY.has(fact.key) || value === null) return undefined;
  const label = valueLabel(settingKey, setting, null);
  return { title: `Use ${label}`, detail: 'Also in code and links, which have their own', edit: { kind: 'set-value', key: settingKey, value: null }, outcome: `Now ${label}` };
}

interface SettingMenuProperties {
  /** The dotted name, with the name of its role or admonition in it. */
  settingKey: string;
  setting: EffectiveSetting;
  /** Gives all settings, for the names of those that this one follows. */
  currentSettings: () => Settings;
  /** Whether the file can be changed. */
  canChange: boolean;
  /**
   * Called with the choice of where the value comes from.
   *
   * @param edit - What to change.
   * @param outcome - What that comes to, in words.
   */
  onChoose: (edit: ThemeEdit, outcome: string) => void;
  /**
   * Called to go to the setting in the file.
   *
   * @param line - 1-based line.
   */
  onShowInYaml: (line: number) => void;
}

/**
 * What can be done with a setting besides giving it another value. Each entry says what it means.
 *
 * @param props - The setting and what to call.
 * @returns The menu, disabled with the reason when it would be empty.
 */
export const SettingMenu = memo(function SettingMenu({ settingKey, setting, currentSettings, canChange, onChoose, onShowInYaml }: SettingMenuProperties): React.JSX.Element {
  const choices = canChange ? [originChoice(settingKey, setting, currentSettings()), noValueChoice(settingKey, setting)].filter((choice) => choice !== undefined) : [];
  const line = (setting.definition ?? setting.ineffective.at(0))?.line;
  const nothing = canChange ? 'This setting has no value yet' : 'This theme does not set it';
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="compact"
          variant="ghost"
          label={`More for ${settingName(setting)}`}
          tooltip="More"
          icon={<MoreHorizontal />}
          disabledReason={choices.length === 0 && line === undefined && nothing}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-w-72">
        {choices.map((choice) => (
          <DropdownMenuItem key={choice.title} onSelect={() => onChoose(choice.edit, choice.outcome)}>
            <span className="min-w-0 break-words">
              {choice.title}
              <span className="block text-xs text-muted-foreground">{choice.detail}</span>
            </span>
          </DropdownMenuItem>
        ))}
        {line !== undefined && <DropdownMenuItem onSelect={() => onShowInYaml(line)}>Show in YAML</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
});
