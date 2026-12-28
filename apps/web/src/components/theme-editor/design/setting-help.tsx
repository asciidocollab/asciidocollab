'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { CircleHelp } from 'lucide-react';
import type { EffectiveSetting } from '@asciidocollab/shared/theme';
import { AnchoredPanel } from '@/components/ui/anchored-panel';
import { Pressable } from '@/components/ui/pressable';
import { originText, valueLabel, type Settings } from '@/lib/theme-editing/setting-origin';
import { acceptedText, settingName, settingTitle } from '@/lib/theme-editing/setting-text';
import { cn } from '@/lib/utilities';
import { DocumentationLink } from '../documentation-link';

/** How long the pointer rests on a name before its card opens, in ms. */
export const REST_MS = 450;
/** How long the card waits for a pointer on its way from the name to it, in ms. */
export const LEAVE_MS = 250;

interface SettingHelpProperties {
  /** The dotted name, with the name of its role or admonition in it. */
  settingKey: string;
  setting: EffectiveSetting;
  /** Gives all settings, for the names of those that this one follows. */
  currentSettings: () => Settings;
  /** The name as the row shows it. */
  label: React.ReactNode;
}

/** What a setting would be without this theme, and why. */
function standardText(settingKey: string, setting: EffectiveSetting, settings: Settings): string {
  if (setting.state === 'unknown' || (setting.state === 'defined' && setting.inherited === undefined)) return 'Unknown, because a theme this one is based on cannot be used here';
  const without: EffectiveSetting = setting.state === 'defined' ? { ...setting, state: 'inherited', origin: setting.inherited?.origin } : setting;
  const { kind, text } = originText({ ...without, ineffective: [] }, settings);
  const value = valueLabel(settingKey, setting, setting.state === 'defined' ? setting.inherited?.value : setting.value);
  return kind === 'unset' ? value : `${value} (${text.charAt(0).toLowerCase()}${text.slice(1)})`;
}

/**
 * The name of a setting, which explains the setting. The card opens under a resting pointer and goes when
 * the pointer leaves. Pressing the name keeps it open, with the focus in it.
 *
 * @param props - The setting and its name.
 * @returns The name with its question mark, and the card while it is open.
 */
export const SettingHelp = memo(function SettingHelp({ settingKey, setting, currentSettings, label }: SettingHelpProperties): React.JSX.Element {
  const { fact } = setting;
  const anchor = useRef<HTMLButtonElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState<'resting' | 'kept'>();
  useEffect(() => () => clearTimeout(timer.current), []);
  const close = useCallback(() => {
    clearTimeout(timer.current);
    setOpen(undefined);
  }, []);
  const enter = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen((now) => now ?? 'resting'), REST_MS);
  };
  const stay = () => clearTimeout(timer.current);
  const leave = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setOpen((now) => (now === 'resting' ? undefined : now)), LEAVE_MS);
  };
  const accepted = acceptedText(fact);
  return (
    <>
      <Pressable
        ref={anchor}
        aria-haspopup="dialog"
        aria-expanded={open !== undefined}
        aria-label={`About ${settingName(setting)}`}
        className="group/name inline-flex min-w-0 cursor-help items-center gap-1 rounded text-sm"
        onPointerEnter={(event) => {
          // A finger that touches the name presses it.
          if (event.pointerType !== 'touch') enter();
        }}
        onPointerLeave={leave}
        onClick={() => {
          stay();
          setOpen(open === 'kept' ? undefined : 'kept');
        }}
      >
        <span className={cn('min-w-0 break-words', setting.state === 'defined' && 'font-medium')}>{label}</span>
        <CircleHelp className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover/name:text-primary" aria-hidden="true" />
      </Pressable>
      {open !== undefined && (
        <AnchoredPanel anchor={anchor} label={`About ${settingTitle(setting)}`} width="narrow" takesFocus={open === 'kept'} onClose={close} onPointerEnter={stay} onPointerLeave={leave}>
          <div className="space-y-2 p-3">
            <div>
              <h4 className="font-medium">{settingTitle(setting)}</h4>
              <p className="mt-1">{fact.description}</p>
              {fact.contributedBy !== undefined && <p className="mt-1 text-xs text-muted-foreground">Added by the {fact.contributedBy} extension.</p>}
            </div>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-words text-xs">
              {accepted !== undefined && (
                <>
                  <dt className="text-muted-foreground">Accepts</dt>
                  <dd>{accepted}</dd>
                </>
              )}
              <dt className="text-muted-foreground">If not set</dt>
              <dd>{standardText(settingKey, setting, currentSettings())}</dd>
              <dt className="text-muted-foreground">In the file</dt>
              <dd>
                <code>{settingKey}</code>
              </dd>
            </dl>
            <DocumentationLink fact={fact} />
          </div>
        </AnchoredPanel>
      )}
    </>
  );
});
