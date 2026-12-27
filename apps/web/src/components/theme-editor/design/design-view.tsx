'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { keepUnchanged, showsTheSame } from '@/lib/theme-editing/keep-unchanged';
import { settingGroups, settingSearch } from '@/lib/theme-editing/setting-lists';
import { isWritten } from '@/lib/theme-editing/setting-origin';
import { previewThemeChange } from '@/lib/theme-editing/parent-change';
import { parentsText } from '@/lib/theme-editing/parent-themes';
import { refusalText } from '@/lib/theme-editing/setting-text';
import { cn } from '@/lib/utilities';
import type { SettingControlProperties } from '../controls/setting-control';
import type { EffectiveTheme } from '../use-effective-theme';
import type { DesignTheme } from './design-theme';
import { EqualValues } from './equal-values';
import { Note } from './note';
import { BasedOn } from './parent-theme';
import { FoundGroup, SettingGroup } from './setting-group';
import { SettingSearch } from './setting-search';
import { UnrecognisedSettings } from './unrecognised-settings';
import { heldRows, type DesignState } from './use-design-state';

/** What the Design view needs. */
export interface DesignViewProperties {
  /** The settings of the open theme. */
  effective: EffectiveTheme;
  /** Every setting, with those of the enabled extensions. */
  facts: readonly SettingFact[];
  /** What the member has opened and chosen. */
  state: DesignState;
  /** Changes the file. */
  onEdit: SettingControlProperties['onEdit'];
  /** Why nothing can be changed, or null. */
  disabledReason: string | null;
  /**
   * Goes to a line of the file in the YAML view.
   *
   * @param line - 1-based line.
   */
  onShowInYaml: (line: number) => void;
  /**
   * Called with another theme to base this one on, to ask before it is done.
   *
   * @param parent - What the file would get in `extends`.
   */
  onProposeParent: (parent: string) => void;
  /** Whether only the number of the values equal to those of the parent is shown. */
  isEqualFolded: boolean;
  /**
   * Called to fold the list of those values or to open it.
   *
   * @param isFolded - What it is to be.
   */
  onFoldEqual: (isFolded: boolean) => void;
}

/** How long a row that the member was led to is marked, in ms. */
const MARKED_MS = 1500;

/**
 * Hold on to everything that a change of the file leaves as it was, so that a press on one control draws that
 * control again and not the hundreds of others.
 *
 * @param effective - The theme of the moment.
 * @param onEdit - Changes the file of the moment.
 * @returns What the rows are drawn from. Its functions, and what the theme only judges with, are always those of the moment.
 */
function useShownTheme({ settings, theme }: EffectiveTheme, onEdit: DesignViewProperties['onEdit']) {
  const latest = useRef({ settings, theme, onEdit });
  const shown = useRef(settings);
  const shownFamilies = useRef(theme.families);
  const shownBasedOnThis = useRef(theme.basedOnThis);
  latest.current = { settings, theme, onEdit };
  const kept = useMemo(() => (shown.current = keepUnchanged(shown.current, settings)), [settings]);
  if (!showsTheSame(shownFamilies.current, theme.families)) shownFamilies.current = theme.families;
  const families = shownFamilies.current;
  if (!showsTheSame(shownBasedOnThis.current, theme.basedOnThis)) shownBasedOnThis.current = theme.basedOnThis;
  const basedOnThis = shownBasedOnThis.current;

  const { path, projectFonts } = theme;
  const shownTheme = useMemo<EffectiveTheme['theme']>(
    () => ({
      families,
      path,
      projectFonts,
      basedOnThis,
      get fonts() {
        return latest.current.theme.fonts;
      },
      get values() {
        return latest.current.theme.values;
      },
      get palette() {
        return latest.current.theme.palette;
      },
    }),
    [families, path, projectFonts, basedOnThis],
  );
  const currentSettings = useCallback(() => latest.current.settings, []);
  const edit = useCallback<DesignViewProperties['onEdit']>((change, adjustment) => latest.current.onEdit(change, adjustment), []);
  return { settings: kept, currentSettings, shownTheme, edit };
}

/**
 * A theme as controls, in the groups of the document they change. The file stays the one record: every
 * control shows what it says and changes only its own value in it.
 *
 * @param props - The theme and what changes it.
 * @returns The list of the theme's own settings or of all, with a search over both.
 */
export function DesignView({ effective, facts, state, onEdit, disabledReason, onShowInYaml, onProposeParent, isEqualFolded, onFoldEqual }: DesignViewProperties): React.JSX.Element {
  const { text, files, theme, source, problem } = effective;
  /** Whether the theme had no value of its own when it was last drawn. */
  const isNew = useRef(false);
  const editFirst: DesignViewProperties['onEdit'] = (change, adjustment) => {
    const done = onEdit(change, adjustment);
    // The other common settings stay in view when a new theme gets its first value.
    if (isNew.current && !('refused' in done)) state.choose({ suggests: true });
    return done;
  };
  const { settings, currentSettings, shownTheme, edit } = useShownTheme(effective, editFirst);
  const isUnreadable = problem !== undefined;
  const [message, setMessage] = useState('');
  // The same words twice in a row are said twice only if the text differs.
  const announce = useCallback((text: string) => setMessage((before) => (before === text ? `${text}\u00A0` : text)), []);
  const design = useMemo<DesignTheme>(() => ({ settings, currentSettings, facts, source, theme: shownTheme, onEdit: edit, disabledReason: isUnreadable ? refusalText({ reason: 'unreadable' }) : disabledReason, onShowInYaml, announce }), [isUnreadable, settings, currentSettings, facts, source, shownTheme, edit, disabledReason, onShowInYaml, announce]);
  const groups = useMemo(() => settingGroups(settings), [settings]);
  const count = useMemo(() => groups.flatMap(({ entries }) => entries).filter(({ setting }) => isWritten(setting)).length, [groups]);

  const equal = useMemo(() => groups.flatMap(({ entries }) => entries.filter(({ setting }) => isWritten(setting) && setting.equalsInherited)), [groups]);
  const { list, suggests, query, choose, marked } = state;
  const root = useRef<HTMLDivElement>(null);
  const focused = useRef<HTMLElement>(null);
  const hold = ({ target }: React.FocusEvent<HTMLElement>) => {
    // The list of a drop-down and the colour area are elsewhere in the page, and belong to the control still.
    if (root.current?.contains(target) !== true) return;
    focused.current = target;
    choose({ held: heldRows(target) });
  };
  useLayoutEffect(() => {
    // A colleague's half-typed word took the focus away, unless the member has moved on since.
    if (!isUnreadable && document.activeElement === document.body) focused.current?.focus({ preventScroll: true });
  }, [isUnreadable]);
  useEffect(() => {
    if (marked === undefined) return;
    // Once it has shown itself, or it would do so again whenever its group is opened.
    const timer = setTimeout(() => choose({ marked: undefined }), MARKED_MS);
    return () => clearTimeout(timer);
  }, [marked, choose]);
  const isSearch = query.trim() !== '';
  const found = useMemo(() => {
    if (!isSearch) return [];
    const isMeant = settingSearch(query);
    return groups.flatMap(({ group, entries }) => {
      const matches = entries.filter((entry) => isMeant(entry));
      return matches.length === 0 ? [] : [{ group, entries: matches }];
    });
  }, [groups, isSearch, query]);
  const foundCount = found.reduce((sum, { entries }) => sum + entries.length, 0);
  const changesNothing = count === 0 && source.unrecognised.length === 0;
  isNew.current = changesNothing;

  return (
    <>
      {problem !== undefined && (
        <div className="sticky top-0 z-20 border-b bg-background p-3 text-sm">
          <Note tone="warning" role="alert">
            {problem.line === undefined ? 'This file cannot be read as a theme' : `Line ${problem.line} cannot be read`}, so the controls wait until it is corrected. {problem.message}
          </Note>
          <div className="mt-2 pl-5">
            <Button size="toolbar" variant="outline" onClick={() => onShowInYaml(problem.line ?? 1)}>
              Show in YAML
            </Button>
          </div>
        </div>
      )}
      {/* It stays as it was last, as a mistake can be a colleague's half-typed word, and what is typed here must outlast it. */}
      <div
        ref={root}
        className={cn('relative', isUnreadable && 'opacity-40')}
        inert={isUnreadable}
        aria-hidden={isUnreadable}
        hidden={isUnreadable && changesNothing}
        onFocus={hold}
        onBlur={() => {
          if (!isUnreadable) focused.current = null;
        }}
      >
      <div className="sticky top-0 z-10 space-y-2 border-b bg-background px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <SegmentedControl
            label="Settings shown"
            value={isSearch ? 'all' : list}
            onChange={(next) => choose({ list: next, suggests: false, query: '' })}
            options={[
              { value: 'defined', label: `In this theme (${count})` },
              { value: 'all', label: 'All settings' },
            ]}
          />
          <SettingSearch query={query} onChange={(next) => choose({ query: next })} />
        </div>
      </div>
      <p role="status" className="sr-only">
        {isSearch ? `${foundCount} ${foundCount === 1 ? 'setting' : 'settings'} found` : message}
      </p>
      {disabledReason !== null && (
        <div className="px-3 pt-2">
          <Note>{disabledReason}</Note>
        </div>
      )}
      {!isSearch && <BasedOn effective={effective} disabledReason={design.disabledReason} changesNothing={changesNothing} onPropose={onProposeParent} />}
      {isSearch && found.map(({ group, entries }) => <FoundGroup key={group.id} group={group} entries={entries} design={design} state={state} />)}
      {isSearch && foundCount === 0 && (
        <div className="p-6 text-center text-sm text-muted-foreground">
          No setting matches “{query.trim()}”.
          <div className="mt-3">
            <Button size="toolbar" variant="outline" onClick={() => choose({ query: '' })}>
              Clear search
            </Button>
          </div>
        </div>
      )}
      {!isSearch && (
        <>
          {changesNothing && list === 'defined' && <p className="border-b p-4 text-center text-sm text-muted-foreground">This theme changes nothing yet. These are the settings that most themes change.</p>}
          {!changesNothing && suggests && list === 'defined' && (
            <div className="flex flex-wrap items-center justify-center gap-2 border-b p-3 text-sm text-muted-foreground">
              The settings that most themes change are listed too.
              <Button size="compact" variant="outline" onClick={() => choose({ suggests: false })}>
                Show only what this theme sets
              </Button>
            </div>
          )}
          {groups.map(({ group, entries }) => (
            <SettingGroup key={group.id} group={group} entries={entries} design={design} state={state} showsAll={list === 'all' || changesNothing || suggests} />
          ))}
          {list === 'defined' && (
            <EqualValues
              entries={equal}
              design={design}
              parents={parentsText(source)}
              isFolded={isEqualFolded}
              onFold={onFoldEqual}
              onPreview={(edit) => previewThemeChange({ text, path: theme.path, files, facts, settings: effective.settings, families: theme.families }, edit)}
            />
          )}
          {list === 'defined' && <UnrecognisedSettings definitions={source.unrecognised} facts={facts} onShowInYaml={onShowInYaml} />}
        </>
      )}
      </div>
    </>
  );
}
