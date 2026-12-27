import { PenLine } from 'lucide-react';
import type { SettingGroup } from '@asciidocollab/shared/theme';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { isChanged, isInPart, type NamedSetting } from '@/lib/theme-editing/setting-lists';

interface PartSwitchProperties {
  group: SettingGroup;
  /** The parts to choose from. */
  parts: readonly string[];
  /** All settings of the group, for the marks on the parts that the theme changes. */
  entries: readonly NamedSetting[];
  part: string;
  side: string | undefined;
  /**
   * Called with the part to show.
   *
   * @param part - One of `parts`.
   */
  onPart: (part: string) => void;
  /**
   * Called with the side to show.
   *
   * @param side - One of the group's sides.
   */
  onSide: (side: string) => void;
}

/** What is long in a row of eight. The tooltip has the whole name. */
const shortName = (part: string): string => part.replace(/^Level (?=\d$)/, '').replace(/ and parts$/, '');

/** One option, with a pencil when the theme changes something there. */
function optionFor(value: string, label: string, changes: number) {
  const tooltip = changes === 0 ? value : `${value}: ${changes} set in this theme`;
  return { value, label, tooltip, ...(changes === 0 ? {} : { icon: <PenLine className="text-primary" /> }) };
}

/** Chooses the part of a group whose settings are shown, such as one heading level. */
export function PartSwitch({ group, parts, entries, part, side, onPart, onSide }: PartSwitchProperties): React.JSX.Element {
  const changed = entries.filter((entry) => isChanged(entry));
  return (
    <div className="space-y-1.5 px-3 pb-1.5 pt-1">
      <SegmentedControl
        layout="fill"
        label={`${group.label}: which part`}
        value={part}
        onChange={onPart}
        options={parts.map((name) => optionFor(name, shortName(name), changed.filter(({ setting }) => setting.fact.part === name).length))}
      />
      {group.sides !== undefined && side !== undefined && (
        <SegmentedControl
          layout="fill"
          label={`${group.label}: which pages`}
          value={side}
          onChange={onSide}
          options={group.sides.map((name) => optionFor(name, name, changed.filter(({ setting }) => isInPart(setting.fact, part, name)).length))}
        />
      )}
    </div>
  );
}
