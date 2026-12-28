import { useState } from 'react';
import { effectiveSettings, readThemeSource, resolveThemeChain, themeSettingFacts } from '@asciidocollab/shared/theme';
import { SettingControl, type SettingControlProperties } from '@/components/theme-editor/controls/setting-control';
import type { ProjectFontChoices } from '@/hooks/use-project-fonts';
import { projectThemeChain } from '@/lib/pdf/project-theme-chain';
import { applyTextEdits } from '@/lib/theme-editing/theme-text';
import { planThemeEdit } from '@/lib/theme-editing/plan-theme-edit';

interface EditableThemeProperties extends Pick<SettingControlProperties, 'settingKey' | 'inline' | 'disabledReason'> {
  /** The theme file at the start. */
  start: string;
  /** What is found in the project. */
  projectFonts?: ProjectFontChoices;
  /** The themes in other folders that are based on it. */
  basedOnThis?: readonly string[];
  /** Takes the changes instead of the file. */
  onEdit?: SettingControlProperties['onEdit'];
}

/** The control of one setting over a theme file in memory, whose text is shown beside it. */
export function EditableTheme({ start, projectFonts, basedOnThis = [], onEdit, ...control }: EditableThemeProperties) {
  const [text, setText] = useState(start);
  const chain = projectThemeChain('my-theme.yml', text, {});
  const settings = effectiveSettings({ source: readThemeSource(text), chain });
  const { fontFamilies, values } = resolveThemeChain(chain).result;
  const setting = settings.get(control.settingKey);
  if (setting === undefined) throw new Error(`no setting ${control.settingKey}`);
  return (
    <>
      <SettingControl
        {...control}
        setting={setting}
        theme={{ families: fontFamilies, path: 'my-theme.yml', projectFonts, basedOnThis, fonts: new Set(fontFamilies.map(({ name }) => name)), values, palette: ['1A4E8A'] }}
        onEdit={(edit, adjustment) => {
          if (onEdit !== undefined) return onEdit(edit, adjustment);
          const plan = planThemeEdit(text, edit, { facts: themeSettingFacts(), settings, families: fontFamilies });
          if ('refused' in plan) return plan;
          setText(applyTextEdits(text, plan.edits));
          return { done: true };
        }}
      />
      <pre data-testid="file">{text}</pre>
      <textarea aria-label="Somebody else" value={text} onChange={(event) => setText(event.target.value)} />
    </>
  );
}
