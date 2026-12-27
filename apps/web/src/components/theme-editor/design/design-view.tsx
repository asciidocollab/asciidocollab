'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { SettingFact } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { settingGroups, settingSearch } from '@/lib/theme-editing/setting-lists';
import { isWritten } from '@/lib/theme-editing/setting-origin';
import { previewThemeChange } from '@/lib/theme-editing/parent-change';
import { DEFAULT_PARENT, parentsText } from '@/lib/theme-editing/parent-themes';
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
 * A theme as controls, in the groups of the document they change. The file stays the one record: every
 * control shows what it says and changes only its own value in it.
 *
 * @param props - The theme and what changes it.
 * @returns The list of the theme's own settings or of all, with a search over both.
 */
export function DesignView({ effective, facts, state, onEdit, disabledReason, onShowInYaml, onProposeParent, isEqualFolded, onFoldEqual }: DesignViewProperties): React.JSX.Element {
  const { text, files, settings, theme, source, problem } = effective;
  const isUnreadable = problem !== undefined;
  const [message, setMessage] = useState('');
  // The same words twice in a row are said twice only if the text differs.
  const announce = useCallback((text: string) => setMessage((before) => (before === text ? `${text}\u00A0` : text)), []);
  const design = useMemo<DesignTheme>(() => ({ settings, facts, source, theme, onEdit, disabledReason: isUnreadable ? refusalText({ reason: 'unreadable' }) : disabledReason, onShowInYaml, announce }), [isUnreadable, settings, facts, source, theme, onEdit, disabledReason, onShowInYaml, announce]);
  const groups = useMemo(() => settingGroups(settings), [settings]);
  const count = useMemo(() => groups.flatMap(({ entries }) => entries).filter(({ setting }) => isWritten(setting)).length, [groups]);

  const equal = useMemo(() => groups.flatMap(({ entries }) => entries.filter(({ setting }) => isWritten(setting) && setting.equalsInherited)), [groups]);
  const { list, query, choose, marked } = state;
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
            onChange={(next) => choose({ list: next, query: '' })}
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
          {groups.map(({ group, entries }) => (
            <SettingGroup key={group.id} group={group} entries={entries} design={design} state={state} showsAll={list === 'all' || changesNothing} />
          ))}
          {list === 'defined' && (
            <EqualValues
              entries={equal}
              design={design}
              parents={parentsText(source)}
              isFolded={isEqualFolded}
              onFold={onFoldEqual}
              onPreview={(edit) => previewThemeChange({ text, path: theme.path, files, facts, settings, families: theme.families }, edit)}
              onBaseOnDefault={source.parents.length === 0 ? () => onProposeParent(DEFAULT_PARENT) : undefined}
            />
          )}
          {list === 'defined' && <UnrecognisedSettings definitions={source.unrecognised} facts={facts} onShowInYaml={onShowInYaml} />}
        </>
      )}
      </div>
    </>
  );
}
