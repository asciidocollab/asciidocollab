'use client';

import { useCallback, useMemo, useState } from 'react';
import type { EffectiveSetting, SettingGroupId } from '@asciidocollab/shared/theme';
import { isChanged } from '@/lib/theme-editing/setting-lists';
import { familyOf, type NameFamily } from '@/lib/theme-editing/setting-names';

/** Which settings are listed: those of the open theme, or every one there is. */
export type DesignList = 'defined' | 'all';

/** Where the member is at work. Its rows stay where they are, whatever happens to the file meanwhile. */
export interface HeldRows {
  /** The setting, and the general one that it is compared under. */
  readonly keys: ReadonlySet<string>;
  /** Whether it is among the less common settings. */
  readonly inMore: boolean;
  /** Whether it is where the same setting of all levels is side by side. */
  readonly ofLevels: boolean;
}

/** What a member has opened and chosen in the Design view. None of it is in the file. */
export interface DesignChoices {
  /** Which settings are listed. */
  readonly list: DesignList;
  /**
   * Whether the common settings are listed beside those of the theme. They are once a control
   * has set the first of its own, as that must not take the others away.
   */
  readonly suggests: boolean;
  /** What is searched for. Empty when nothing is. */
  readonly query: string;
  /** The chosen part of each group, for those where one was chosen. */
  readonly parts: Readonly<Partial<Record<SettingGroupId, string>>>;
  /** The chosen side of a part that has sides. */
  readonly side?: string;
  /**
   * The chosen role and kind of admonition, each with the name it had before the last one. The first that
   * exists is shown, so that a rename that is undone leads to the old name.
   */
  readonly names: Readonly<Partial<Record<NameFamily, readonly string[]>>>;
  /** The names that were added last. They are not in the file until one of their settings has a value. */
  readonly added: Readonly<Partial<Record<NameFamily, string>>>;
  /** The groups that are closed. */
  readonly folded: ReadonlySet<SettingGroupId>;
  /** The groups whose less common settings are shown. */
  readonly more: ReadonlySet<SettingGroupId>;
  /** The general settings that are shown for every part. */
  readonly compared: ReadonlySet<string>;
  /** The control that has the focus, or had it last. */
  readonly held?: HeldRows;
  /** The setting that the member was led to last, with something that is new each time. */
  readonly marked?: { readonly key: string; readonly at: symbol };
}

/** The choices in the Design view, and how to change them. */
export interface DesignState extends DesignChoices {
  /**
   * Changes some choices.
   *
   * @param next - The new choices, or how they follow from those of the moment.
   */
  choose: (next: Partial<DesignChoices> | ((now: DesignChoices) => Partial<DesignChoices>)) => void;
  /**
   * Opens the place of a setting and leads the member to its row.
   *
   * @param key - The dotted name of the setting.
   * @param setting - What is known about it.
   */
  reveal: (key: string, setting: EffectiveSetting) => void;
}

const START: DesignChoices = { list: 'defined', suggests: false, query: '', parts: {}, names: {}, added: {}, folded: new Set(), more: new Set(), compared: new Set() };

/**
 * Find the rows that must stay in place, because the member is at their control.
 *
 * @param target - What has got the focus in the Design view.
 * @returns The rows, or undefined when it is something else than a control.
 */
export function heldRows(target: Element): HeldRows | undefined {
  if (target.closest('[data-control]') === null) return undefined;
  const { setting } = target.closest<HTMLElement>('[data-setting]')?.dataset ?? {};
  const { comparedWith } = target.closest<HTMLElement>('[data-compared-with]')?.dataset ?? {};
  return { keys: new Set([setting, comparedWith].filter((key) => key !== undefined)), inMore: target.closest('[data-more]') !== null, ofLevels: target.closest('[data-levels]') !== null };
}

/**
 * The same set with one thing in it, or without it if it was there.
 *
 * @param set - What is chosen now.
 * @param value - What was pressed.
 * @returns A new set.
 */
export function toggled<Value>(set: ReadonlySet<Value>, value: Value): ReadonlySet<Value> {
  const next = new Set(set);
  if (!next.delete(value)) next.add(value);
  return next;
}

/**
 * Hold what a member has opened and chosen in the Design view. It belongs to the editor, so that a look at
 * the YAML loses nothing.
 *
 * @returns The choices and what changes them.
 */
export function useDesignState(): DesignState {
  const [choices, setChoices] = useState(START);
  const choose = useCallback<DesignState['choose']>((next) => setChoices((now) => ({ ...now, ...(typeof next === 'function' ? next(now) : next) })), []);
  const reveal = useCallback<DesignState['reveal']>(
    (key, setting) => {
      const { group, part, side, common } = setting.fact;
      const family = familyOf(setting.fact);
      choose((now) => ({
        list: isChanged({ key, setting }) ? now.list : 'all',
        query: '',
        parts: part === undefined ? now.parts : { ...now.parts, [group]: part },
        names: family === undefined || setting.family === undefined ? now.names : { ...now.names, [family]: [setting.family] },
        side: side ?? now.side,
        folded: new Set([...now.folded].filter((id) => id !== group)),
        more: common ? now.more : new Set([...now.more, group]),
        marked: { key, at: Symbol(key) },
      }));
    },
    [choose],
  );
  return useMemo(() => ({ ...choices, choose, reveal }), [choices, choose, reveal]);
}
