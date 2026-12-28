'use client';

import { useState } from 'react';
import type { ValueForm } from '@asciidocollab/shared/theme';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { chosenOption, inputShape, textOf, typedValue, type ShownValue } from '@/lib/theme-editing/setting-input';
import type { ThemeValue } from '@/lib/theme-editing/theme-value-text';
import { OptionsField, ValueField, type FieldBasics } from './value-field';

interface PartProperties extends FieldBasics {
  settingKey: string;
  form: ValueForm;
  shown: ShownValue;
  /**
   * Called with a new value for this part.
   *
   * @param value - The value for the file.
   * @param adjustment - The same for all changes of one movement.
   */
  onValue: (value: ThemeValue, adjustment?: symbol) => void;
}

/** The field for one part, whatever kind of value it is. */
function PartField({ settingKey, form, shown, onValue, ...basics }: PartProperties) {
  const { options, field } = inputShape(settingKey, [form]);
  if (field === undefined) {
    return <OptionsField {...basics} options={options} chosen={chosenOption([form], options, shown.text)} text={shown.text} onChoose={onValue} />;
  }
  return (
    <ValueField
      {...basics}
      form={field}
      shown={shown}
      onFont={onValue}
      onText={(text, adjustment) => {
        const value = typedValue([form], text);
        if (value !== undefined) onValue(value, adjustment);
      }}
    />
  );
}

const partName = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1).replaceAll('-', ' ');

function PartRow({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <span className="block text-xs text-muted-foreground" aria-hidden="true">{partName(name)}</span>
      {children}
    </div>
  );
}

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-2';

interface SidesFieldProperties extends FieldBasics {
  settingKey: string;
  form: Extract<ValueForm, { kind: 'sides' }>;
  /** One value for each side. */
  shown: readonly ShownValue[];
  /** Which of them are to blame when the value is wrong. */
  wrong: readonly boolean[];
  /**
   * Called with one value for all sides.
   *
   * @param value - The value for the file.
   * @param adjustment - The same for all changes of one movement.
   */
  onAll: (value: ThemeValue, adjustment?: symbol) => void;
  /**
   * Called with the value of one side.
   *
   * @param index - Which side.
   * @param value - Its value for the file.
   * @param adjustment - The same for all changes of one movement.
   */
  onSide: (index: number, value: ThemeValue, adjustment?: symbol) => void;
}

/**
 * The sides of a margin or a border: one field while they are equal, or one for each.
 *
 * @param props - The sides and what to call.
 * @returns The switch between the two, and the fields.
 */
export function SidesField({ settingKey, form, shown, wrong, onAll, onSide, ...basics }: SidesFieldProperties) {
  const areEqual = shown.every(({ text }) => text === shown[0].text);
  const [mode, setMode] = useState<'all' | 'each'>('all');
  // One field cannot show values that differ. There stays one for each when they become the same, as the
  // member can be on the way to another value in one of them.
  if (!areEqual && mode === 'all') setMode('each');
  const many = form.order.length > 2;
  return (
    <div className="min-w-0 space-y-2">
      <SegmentedControl
        size="compact"
        kind="radio"
        label={`${basics.label}: which sides`}
        value={mode}
        onChange={setMode}
        options={[
          { value: 'all', label: many ? 'All sides' : 'Both', tooltip: areEqual ? undefined : 'These values differ' },
          { value: 'each', label: many ? 'Each side' : 'Each' },
        ]}
      />
      {mode === 'all' ? (
        <PartField {...basics} settingKey={settingKey} form={form.of} shown={shown[0]} onValue={onAll} />
      ) : (
        <div className={GRID}>
          {form.order.map((name, index) => (
            <PartRow key={name} name={name}>
              <PartField
                {...basics}
                inline={false}
                invalid={basics.invalid && wrong[index]}
                label={`${basics.label}, ${name}`}
                disabledReason={basics.disabledReason ?? (form.withoutEffect?.includes(name) ? 'The PDF does not use this side' : undefined)}
                settingKey={settingKey}
                form={form.of}
                shown={shown[index]}
                onValue={(value, adjustment) => onSide(index, value, adjustment)}
              />
            </PartRow>
          ))}
        </div>
      )}
    </div>
  );
}

interface NamedPartsFieldProperties extends FieldBasics {
  settingKey: string;
  names: readonly string[];
  forms: readonly ValueForm[];
  /** One value for each name, all empty when the file has something else. */
  shown: readonly ShownValue[];
  /** Which of them are to blame when the value is wrong. */
  wrong: readonly boolean[];
  /** What the file has as a whole. When it changes, what was entered for some of the parts is out of date. */
  current: string;
  /**
   * Called when every part has a value.
   *
   * @param value - The list for the file.
   * @param adjustment - The same for all changes of one movement.
   */
  onList: (value: readonly ThemeValue[], adjustment?: symbol) => void;
}

/**
 * Values that only mean something together, such as a width and a height.
 *
 * @param props - The parts and what to call.
 * @returns One field for each. The file changes when all have a value, which for a text can be an empty one.
 */
export function NamedPartsField({ settingKey, names, forms, shown, wrong, current, onList, ...basics }: NamedPartsFieldProperties) {
  const [{ drafts, of }, setEntered] = useState<{ readonly drafts: ReadonlyMap<number, ThemeValue>; readonly of: string }>({ drafts: new Map(), of: current });
  if (of !== current) setEntered({ drafts: new Map(), of: current });
  return (
    <div className={GRID}>
      {names.map((name, index) => {
        const draft = drafts.get(index);
        return (
          <PartRow key={name} name={name}>
            <PartField
              {...basics}
              inline={false}
              invalid={basics.invalid && wrong[index]}
              label={`${basics.label}, ${name.replaceAll('-', ' ')}`}
              settingKey={settingKey}
              form={forms[index]}
              shown={draft === undefined ? shown[index] : { text: textOf(draft), value: draft, calculated: false }}
              onValue={(value, adjustment) => {
                const values = names.map((_, at) => (at === index ? value : (drafts.get(at) ?? shown[at].written)));
                const complete = values.flatMap((part) => (part === undefined || part === null ? [] : [part]));
                // They stay until the file has them, as they can be refused.
                setEntered({ drafts: new Map(drafts).set(index, value), of: current });
                if (complete.length === names.length) onList(complete, adjustment);
              }}
            />
          </PartRow>
        );
      })}
    </div>
  );
}
