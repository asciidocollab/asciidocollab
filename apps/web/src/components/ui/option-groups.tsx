"use client";

import * as React from "react";

interface GroupedOption {
  value: string;
  group?: string;
}

interface OptionGroupsProperties<Option extends GroupedOption> {
  options: readonly Option[];
  render: (option: Option, index: number) => React.ReactNode;
  // The parts of a library list, which name the group themselves.
  Group?: React.ElementType;
  Label?: React.ElementType;
}

const LABEL = "px-2 pb-1 pt-2 text-xs font-medium text-muted-foreground";

/** A group in a plain list box, named by the heading in it. */
function PlainGroup({ name, children }: { name: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={name}>
      <div aria-hidden="true" className={LABEL}>
        {name}
      </div>
      {children}
    </div>
  );
}

/** The rows of a list, with a heading over each run of options that share a `group`. */
export function OptionGroups<Option extends GroupedOption>({ options, render, Group, Label }: OptionGroupsProperties<Option>) {
  const runs: { name: string | undefined; rows: { option: Option; index: number }[] }[] = [];
  for (const [index, option] of options.entries()) {
    const last = runs.at(-1);
    if (last !== undefined && last.name === option.group) last.rows.push({ option, index });
    else runs.push({ name: option.group, rows: [{ option, index }] });
  }
  return runs.map(({ name, rows }) => {
    const children = rows.map(({ option, index }) => render(option, index));
    const key = rows[0].option.value;
    if (name === undefined) return <React.Fragment key={key}>{children}</React.Fragment>;
    if (Group === undefined || Label === undefined) {
      return (
        <PlainGroup key={key} name={name}>
          {children}
        </PlainGroup>
      );
    }
    return (
      <Group key={key}>
        <Label className={LABEL}>{name}</Label>
        {children}
      </Group>
    );
  });
}
