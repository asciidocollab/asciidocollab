'use client';

import { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronRight, Equal } from 'lucide-react';
import { AppDialog } from '@/components/ui/app-dialog';
import { Button } from '@/components/ui/button';
import { Pressable } from '@/components/ui/pressable';
import type { ThemeChangePreview } from '@/lib/theme-editing/parent-change';
import type { ThemeEdit, ThemeEditRefusal } from '@/lib/theme-editing/plan-theme-edit';
import type { NamedSetting } from '@/lib/theme-editing/setting-lists';
import { valueLabel } from '@/lib/theme-editing/setting-origin';
import { refusalText, settingTitle } from '@/lib/theme-editing/setting-text';
import { ChangedValues, changeCountText } from './changed-values';
import { useRefusal } from '../use-refusal';
import type { DesignTheme } from './design-theme';
import { Note } from './note';
import { toggled } from './use-design-state';
import { ValueLook } from './value-look';

interface EqualValuesProperties {
  /** The settings with such values. */
  entries: readonly NamedSetting[];
  design: DesignTheme;
  /** What the theme is based on, in the middle of a sentence. */
  parents: string;
  /** Whether only their number is shown. */
  isFolded: boolean;
  /**
   * Called to fold the list or to open it.
   *
   * @param isFolded - What it is to be.
   */
  onFold: (isFolded: boolean) => void;
  /**
   * Works out what a change would make different.
   *
   * @param edit - The change.
   * @returns The values that differ, or why the change cannot be made.
   */
  onPreview: (edit: ThemeEdit) => ThemeChangePreview | { readonly refused: ThemeEditRefusal };
}

const follow = (keys: readonly string[]): ThemeEdit => ({ kind: 'reset', keys });
const countText = (count: number): string => (count === 1 ? '1 value' : `${count} values`);

/**
 * The values that this theme sets to what they would be anyway. Whether that was on purpose only the
 * member knows, so nothing calls them needless: each can stay, or follow the other theme.
 *
 * @param props - The values and what changes them.
 * @returns The folded list, or nothing when there are none.
 */
export function EqualValues({ entries, design, parents, isFolded, onFold, onPreview }: EqualValuesProperties): React.JSX.Element | null {
  const id = useId();
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [refusal, setRefusal] = useRefusal(design.settings, picked);
  const [asked, setAsked] = useState<readonly string[]>();

  // A colleague may have changed one of them since.
  const stillEqual = (chosen: ReadonlySet<string>) => entries.map(({ key }) => key).filter((key) => chosen.has(key));
  const keys = stillEqual(picked);
  // Worked out anew for each state of the file, so that what is agreed to is what is done.
  const askedKeys = stillEqual(new Set(asked));
  const isPointless = asked !== undefined && askedKeys.length === 0;
  useEffect(() => {
    if (!isPointless) return;
    // Or the question would come back by itself once they are equal again.
    setAsked(undefined);
    setRefusal('Somebody changed what was to follow, so nothing was done.');
  }, [isPointless, setRefusal]);
  if (entries.length === 0) return null;
  const preview = askedKeys.length === 0 ? undefined : onPreview(follow(askedKeys));
  const refused = preview !== undefined && 'refused' in preview ? refusalText(preview.refused) : undefined;
  const outcome = preview === undefined || 'refused' in preview ? { changes: [], otherFonts: false } : preview;
  const Mark = isFolded ? ChevronRight : ChevronDown;
  const { disabledReason } = design;
  const letFollow = (chosen: readonly string[]) => {
    const result = design.onEdit(follow(chosen));
    setAsked(undefined);
    if ('refused' in result) {
      setRefusal(refusalText(result.refused));
      return;
    }
    setRefusal(undefined);
    setPicked(new Set());
    design.announce(`${countText(chosen.length)} now ${chosen.length === 1 ? 'follows' : 'follow'} ${parents}.`);
  };
  const ask = () => {
    const first = onPreview(follow(keys));
    if ('refused' in first) setRefusal(refusalText(first.refused));
    else if (first.changes.length > 0 || first.otherFonts) setAsked(keys);
    else letFollow(keys);
  };
  return (
    <section aria-labelledby={id} className="border-b py-1.5">
      <h3>
        <Pressable aria-expanded={!isFolded} className="flex w-full items-center gap-1 rounded px-2 py-1 text-left text-sm font-semibold" onClick={() => onFold(!isFolded)}>
          <Mark className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span id={id}>{`${countText(entries.length)} equal to ${parents}`}</span>
        </Pressable>
      </h3>
      {!isFolded && (
        <div className="px-3 pb-1">
          <p className="py-1 text-xs text-muted-foreground">{`These stay as they are, even when ${parents} ${parents.startsWith('the themes') || parents.startsWith('the built-in') ? 'change' : 'changes'}. Let those follow that you did not choose on purpose.`}</p>
          {entries.map(({ key, setting }) => (
            <label key={key} className="flex items-center gap-2 rounded px-1 py-1.5 text-sm hover:bg-muted/40">
              <input
                type="checkbox"
                disabled={disabledReason !== null}
                className="h-4 w-4 shrink-0 accent-[hsl(var(--primary))]"
                checked={picked.has(key)}
                onChange={() => setPicked(toggled(picked, key))}
              />
              <span className="min-w-0 flex-1 break-words">{settingTitle(setting)}</span>
              <span className="max-w-[45%]">
                <ValueLook fact={setting.fact} label={valueLabel(key, setting, setting.value)} value={setting.value} />
              </span>
            </label>
          ))}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Button size="toolbar" disabledReason={disabledReason ?? (keys.length === 0 && 'Select the values first')} onClick={ask}>
              {`Let ${keys.length === 0 ? 'them' : keys.length} follow`}
            </Button>
            <Button size="toolbar" variant="ghost" disabledReason={disabledReason} onClick={() => setPicked(keys.length === entries.length ? new Set() : new Set(entries.map(({ key }) => key)))}>
              {keys.length === entries.length ? 'Select none' : 'Select all'}
            </Button>
          </div>
          {refusal !== undefined && (
            <Note tone="warning" role="alert">
              {refusal}
            </Note>
          )}
        </div>
      )}
      {preview !== undefined && (
        <AppDialog
          open
          onOpenChange={(open) => !open && setAsked(undefined)}
          icon={Equal}
          size="md"
          dismissal="escape"
          title={`Let ${countText(askedKeys.length)} follow?`}
          description={refused === undefined ? `${changeCountText(outcome)} Others in this theme are calculated from them.` : 'They stay as they are for now.'}
          footer={
            <>
              <Button variant="outline" onClick={() => setAsked(undefined)}>
                Cancel
              </Button>
              <Button disabledReason={disabledReason ?? refused} onClick={() => letFollow(askedKeys)}>
                Let them follow
              </Button>
            </>
          }
        >
          {refused === undefined ? (
            <ChangedValues changes={outcome.changes} />
          ) : (
            <Note tone="warning" role="alert">
              {refused}
            </Note>
          )}
        </AppDialog>
      )}
    </section>
  );
}
