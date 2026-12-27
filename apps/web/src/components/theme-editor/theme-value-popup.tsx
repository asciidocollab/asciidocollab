'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { EditorView } from '@codemirror/view';
import { X } from 'lucide-react';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { AnchoredPanel, type PanelAnchor } from '@/components/ui/anchored-panel';
import { Button, IconButton } from '@/components/ui/button';
import { themeValueAnchor } from '@/lib/codemirror/theme/theme-value-widgets';
import { usedText } from '@/lib/theme-editing/setting-input';
import { limitTexts } from '@/lib/theme-editing/setting-origin';
import { refusalText, settingTitle } from '@/lib/theme-editing/setting-text';
import { DocumentationLink } from './documentation-link';
import { SettingControl, type SettingControlProperties } from './controls/setting-control';
import { Note } from './design/note';
import type { EffectiveTheme } from './use-effective-theme';
import { useRefusal } from './use-refusal';

/** What the popup of a value needs. */
export interface ThemeValuePopupProperties {
  /** The editor that the value is in. */
  view: EditorView;
  /** The dotted name of the setting. */
  settingKey: string;
  /** The settings of the theme. */
  effective: EffectiveTheme;
  /** Every setting, with those of the enabled extensions. */
  facts: readonly SettingFact[];
  /** Changes the file. */
  onEdit: SettingControlProperties['onEdit'];
  /** Why the file cannot be changed at present, or `null`. */
  disabledReason: string | null;
  /** Goes to the setting among the others in the Design view, for one that is there. */
  onShowInDesign?: () => void;
  /** Called when the member is done, or when the value is no longer in the file. */
  onClose: () => void;
}

/**
 * The control of a value in the YAML, below the button behind it, with what there is to know about the
 * setting. It stays open after a choice, so that the member sees the sample change and can choose again.
 *
 * @param props - The setting, its theme and what changes the file.
 * @returns The panel, or nothing when the file has no such value.
 */
export function ThemeValuePopup({ view, settingKey, effective, facts, onEdit, disabledReason: fileReason, onShowInDesign, onClose }: ThemeValuePopupProperties): React.JSX.Element | null {
  const setting = effective.settings.get(settingKey);
  const isThere = setting?.state === 'defined';
  const anchor = useRef<PanelAnchor | null>(null);
  anchor.current = useMemo(() => themeValueAnchor(view, settingKey, facts), [view, settingKey, facts]);
  const [refusal, setRefusal] = useRefusal(effective);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (isThere) return;
    // It had the focus, which would otherwise be nowhere.
    view.focus();
    close.current();
  }, [isThere, view]);
  const control = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // A list and a colour take the focus by themselves. For the rest the first field has it, not the panel around it.
    const fields = control.current;
    if (fields === null || fields.contains(document.activeElement)) return;
    (fields.querySelector('input') ?? fields.querySelector('button'))?.focus({ preventScroll: true });
  }, []);
  if (setting === undefined || !isThere) return null;

  const { fact, inherited } = setting;
  const standard = usedText(inherited?.value);
  const disabledReason = fileReason ?? (effective.problem === undefined ? null : refusalText({ reason: 'unreadable' }));
  const title = settingTitle(setting);
  const finish = () => {
    view.focus();
    onClose();
  };

  return (
    <AnchoredPanel anchor={anchor} label={title} width="narrow" onClose={onClose} data-testid="theme-value-popup">
      <div className="space-y-3 p-3">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <h2 className="font-medium">{title}</h2>
            <p className="text-xs text-muted-foreground">{fact.description}</p>
          </div>
          <IconButton size="compact" variant="ghost" label="Close" icon={<X />} onClick={finish} />
        </div>
        <div ref={control}>
          <SettingControl settingKey={settingKey} setting={setting} theme={effective.theme} onEdit={onEdit} disabledReason={disabledReason} inline />
        </div>
        {limitTexts(setting, effective.settings).map((limit) => (
          <Note key={limit}>{limit}</Note>
        ))}
        {disabledReason !== null && (
          <p role="status" className="text-xs text-muted-foreground">
            {disabledReason}
          </p>
        )}
        <div className="space-y-1 border-t pt-2">
          <Button
            size="compact"
            variant="ghost"
            disabledReason={disabledReason}
            onClick={() => {
              const result = onEdit({ kind: 'reset', keys: [settingKey] });
              if ('refused' in result) setRefusal(refusalText(result.refused));
              else finish();
            }}
          >
            {standard === '' ? 'Reset to default' : <span className="max-w-60 truncate">Reset to default ({standard})</span>}
          </Button>
          {refusal !== undefined && (
            <p role="alert" className="text-xs text-[hsl(var(--warning))]">
              {refusal}
            </p>
          )}
          {onShowInDesign !== undefined && (
            <Button size="compact" variant="ghost" onClick={onShowInDesign}>
              Show in Design
            </Button>
          )}
          <div className="px-2">
            <DocumentationLink fact={fact} />
          </div>
        </div>
      </div>
    </AnchoredPanel>
  );
}
