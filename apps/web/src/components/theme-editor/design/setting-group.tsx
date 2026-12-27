'use client';

import { useId, useState } from 'react';
import { ChevronDown, ChevronRight, Plus } from 'lucide-react';
import type { SettingGroup as Group } from '@asciidocollab/shared/theme';
import { Button } from '@/components/ui/button';
import { Pressable } from '@/components/ui/pressable';
import { isChanged, isInPart, settingsOfLevelsOnly, type NamedSetting } from '@/lib/theme-editing/setting-lists';
import { NAME_GROUPS } from '@/lib/theme-editing/setting-names';
import { isWritten } from '@/lib/theme-editing/setting-origin';
import { LevelsSideBySide } from './compare-parts';
import type { DesignTheme } from './design-theme';
import { PartSwitch } from './part-switch';
import { FamilySettings, type Naming } from './setting-families';
import { SettingRow } from './setting-row';
import { MoreSettings, Sections, SettingRows } from './setting-rows';
import { toggled, type DesignState } from './use-design-state';

/** The most settings of a group that a search shows at once. */
const MOST_FOUND = 12;

interface SettingGroupProperties {
  group: Group;
  /** All settings of the group. */
  entries: readonly NamedSetting[];
  design: DesignTheme;
  state: DesignState;
  /** Whether every setting is listed, and not only what the theme changes. */
  showsAll: boolean;
}

interface FrameProperties {
  group: Group;
  /** What closes the group and opens it again. Without it, the group is always open. */
  state?: DesignState;
  /** What can be done with the group as a whole, at the right of its heading. */
  action?: React.ReactNode;
  children: React.ReactNode;
}

/** The heading of a group, which can open and close it. What is closed is not drawn. */
function GroupFrame({ group, state, action, children }: FrameProperties) {
  const id = useId();
  const isOpen = state === undefined || !state.folded.has(group.id);
  const Mark = isOpen ? ChevronDown : ChevronRight;
  return (
    <section aria-labelledby={id} data-group={group.id} className="border-b py-1.5">
      <div className="flex items-center gap-2 pr-3">
        <h3 className="min-w-0 flex-1">
          {state === undefined ? (
            <span id={id} className="block px-3 py-1 text-sm font-semibold">{group.label}</span>
          ) : (
            <Pressable
              aria-expanded={isOpen}
              className="flex w-full items-center gap-1 rounded px-2 py-1 text-sm font-semibold"
              onClick={() => state.choose((now) => ({ folded: toggled(now.folded, group.id) }))}
            >
              <Mark className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span id={id}>{group.label}</span>
            </Pressable>
          )}
        </h3>
        {action}
      </div>
      {isOpen && children}
    </section>
  );
}

/** What a search found in a group. The settings name the part they belong to, as there is no switch. */
function FoundSettings({ entries, design, state, group }: Omit<SettingGroupProperties, 'showsAll'>) {
  const showsMore = state.more.has(group.id);
  const shown = showsMore ? entries : entries.slice(0, MOST_FOUND);
  return (
    <>
      {shown.map(({ key, setting: { fact, family } }) => {
        const place = [fact.contributedBy, fact.part, fact.side, family].filter((name) => name !== undefined);
        return (
          <SettingRow
            key={key}
            settingKey={key}
            design={design}
            label={
              <>
                {place.map((name) => (
                  <span key={name} className="text-muted-foreground">{`${name} › `}</span>
                ))}
                {fact.label}
              </>
            }
          />
        );
      })}
      {entries.length > shown.length && (
        <div className="px-2">
          <Button size="compact" variant="ghost" icon={<ChevronRight />} onClick={() => state.choose((now) => ({ more: toggled(now.more, group.id) }))}>
            {`${entries.length - shown.length} more found`}
          </Button>
        </div>
      )}
    </>
  );
}

/**
 * The settings of one part of the document. A group whose settings repeat, as for each heading level, has
 * a switch between its parts.
 *
 * @param props - The group, its settings and what the member has opened.
 * @returns The group, or nothing when none of its settings is listed.
 */
export function SettingGroup({ group, entries, design, state, showsAll }: SettingGroupProperties): React.JSX.Element | null {
  const { held } = state;
  const names = NAME_GROUPS[group.id];
  const [naming, setNaming] = useState<Naming>();
  const isListed = (entry: NamedSetting) => showsAll || isChanged(entry) || held?.keys.has(entry.key) === true;
  const listed = entries.filter((entry) => isListed(entry));
  if (listed.length === 0 && naming === undefined && (names === undefined || !(showsAll || state.added[names.family] !== undefined))) return null;

  // A part without any setting has nothing to show, but that of the names has those that can be added.
  const parts = (group.parts ?? []).filter((name) => name === names?.part || entries.some(({ setting }) => setting.fact.part === name));
  const hasParts = parts.length > 0;
  const firstChanged = (names: readonly string[], isIn: (entry: NamedSetting, name: string) => boolean) => (showsAll ? undefined : names.find((name) => listed.some((entry) => isIn(entry, name))));
  const { part: heldPart, side: heldSide } = entries.find(({ key }) => held?.keys.has(key))?.setting.fact ?? {};
  // The sizes of all levels are shown with the first part, whichever level is being changed.
  const chosen = state.parts[group.id] ?? (heldPart !== undefined && held?.ofLevels ? parts.at(0) : heldPart);
  const part = (chosen !== undefined && parts.includes(chosen) ? chosen : undefined) ?? firstChanged(parts, ({ setting }, name) => setting.fact.part === name) ?? parts.at(0) ?? '';
  const sides = group.sides ?? [];
  const side = state.side ?? heldSide ?? firstChanged(sides, ({ setting }, name) => isInPart(setting.fact, part, name)) ?? sides.at(0);

  const whole = hasParts ? listed.filter(({ setting }) => setting.fact.part === undefined) : [];
  const shown = hasParts ? listed.filter(({ setting }) => isInPart(setting.fact, part, side)) : listed;
  const isFirst = ({ key, setting }: NamedSetting) => (held?.keys.has(key) ? !held.inMore : !showsAll || setting.fact.common || isWritten(setting));
  const levels = part === parts.at(0) ? settingsOfLevelsOnly(entries).map((found) => found.filter((entry) => isListed(entry))).filter((found) => found.length > 0) : [];
  const rows = { all: entries, design, state };
  const showsNames = names !== undefined && (names.part === undefined || names.part === part);
  const add = names !== undefined && (
    <Button
      size="compact"
      variant="ghost"
      icon={<Plus />}
      data-add-name=""
      disabledReason={design.disabledReason}
      onClick={() => {
        setNaming({});
        state.choose((now) => ({ folded: new Set([...now.folded].filter((id) => id !== group.id)), parts: names.part === undefined ? now.parts : { ...now.parts, [group.id]: names.part } }));
      }}
    >
      {names.family === 'role' ? 'Add role' : 'Add admonition'}
    </Button>
  );
  return (
    <GroupFrame group={group} state={state} action={add}>
      <SettingRows entries={whole} {...rows} />
      {hasParts && (
        <PartSwitch
          group={group}
          parts={parts}
          entries={entries}
          part={part}
          side={side}
          onPart={(name) => state.choose((now) => ({ parts: { ...now.parts, [group.id]: name } }))}
          onSide={(name) => state.choose({ side: name })}
        />
      )}
      {showsNames && <FamilySettings family={names.family} group={group} design={design} state={state} showsAll={showsAll} naming={naming} onNaming={setNaming} />}
      {levels.map((found) => (
        <LevelsSideBySide key={found[0].key} entries={found} design={design} />
      ))}
      {!showsNames && (
        <>
          {group.id === 'extensions' ? <Sections entries={shown} {...rows} /> : <SettingRows entries={shown.filter((entry) => isFirst(entry))} {...rows} />}
          <MoreSettings entries={shown.filter((entry) => !isFirst(entry))} group={group} {...rows} />
        </>
      )}
      {hasParts && !showsNames && shown.length === 0 && levels.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm text-muted-foreground">
          This theme sets nothing here.
          <Button size="compact" variant="outline" onClick={() => state.choose((now) => ({ list: 'all', parts: { ...now.parts, [group.id]: part } }))}>
            Show all settings
          </Button>
        </div>
      )}
    </GroupFrame>
  );
}

/** What a search found in one part of the document. It is shown also when the group is closed in the list. */
export function FoundGroup(properties: Omit<SettingGroupProperties, 'showsAll'>): React.JSX.Element {
  return (
    <GroupFrame group={properties.group}>
      <FoundSettings {...properties} />
    </GroupFrame>
  );
}
