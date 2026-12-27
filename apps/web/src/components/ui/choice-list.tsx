"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utilities";
import { Pressable } from "./pressable";
import { OptionGroups } from "./option-groups";
import type { SelectOption } from "./select";

/** Settings of a list that shows every choice at once. */
export interface ChoiceListProperties<Value extends string> {
  label: string;
  options: readonly SelectOption<Value>[];
  // Matches no option while the choice is still to be made.
  value: string;
  onChange: (value: Value) => void;
  // Why it cannot be changed.
  disabledReason?: string | false | null;
}

const MOVES: Readonly<Record<string, (index: number, last: number) => number>> = {
  ArrowDown: (index, last) => Math.min(index + 1, last),
  ArrowUp: (index) => Math.max(index - 1, 0),
  Home: () => 0,
  End: (_, last) => last,
};

/**
 * All the choices of a `Select` in the open, for a popup, where a second thing to open would be one press too many.
 * The arrow keys and the first letter of a name move through it; Enter, Space or a press takes a choice.
 *
 * @param props - The choices and what to call.
 * @returns A list box with one tab stop, which takes the focus of the panel it is in.
 */
export function ChoiceList<Value extends string>({ label, options, value, onChange, disabledReason }: ChoiceListProperties<Value>) {
  const list = React.useRef<HTMLDivElement>(null);
  const chosen = Math.max(0, options.findIndex((option) => option.value === value));
  const [stop, setStop] = React.useState(chosen);
  const isLocked = Boolean(disabledReason);

  const rowAt = (index: number) => list.current?.querySelectorAll("[role='option']")[index];

  React.useLayoutEffect(() => {
    // Only the list scrolls, never the page around it. jsdom has no layout to scroll in.
    const row = rowAt(chosen);
    if (row instanceof HTMLElement && list.current !== null) list.current.scrollTop = row.offsetTop - list.current.offsetTop - list.current.clientHeight / 2;
  }, [chosen]);

  const goTo = (index: number) => {
    const row = rowAt(index);
    if (row instanceof HTMLElement) row.focus();
  };

  return (
    <div
      ref={list}
      role="listbox"
      aria-label={label}
      aria-disabled={isLocked || undefined}
      className="max-h-64 overflow-y-auto"
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const last = options.length - 1;
        if (Object.hasOwn(MOVES, event.key)) {
          event.preventDefault();
          goTo(MOVES[event.key](stop, last));
        } else if (event.key.length === 1 && event.key !== " ") {
          const after = [...options.keys()].map((step) => (stop + 1 + step) % options.length);
          const next = after.find((index) => options[index].label.toLowerCase().startsWith(event.key.toLowerCase()));
          if (next !== undefined) goTo(next);
        }
      }}
    >
      <OptionGroups options={options} render={(option, index) => {
        const isChosen = option.value === value;
        const reason = disabledReason || option.unavailable;
        return (
          <Pressable
            key={option.value}
            role="option"
            aria-selected={isChosen}
            aria-disabled={Boolean(reason) || undefined}
            tooltip={reason || undefined}
            tabIndex={index === stop ? 0 : -1}
            data-initial-focus={index === chosen ? "" : undefined}
            onFocus={() => setStop(index)}
            onClick={() => {
              if (!reason) onChange(option.value);
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-accent aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
              isChosen && "bg-accent font-medium"
            )}
          >
            {option.icon}
            <span className="min-w-0 flex-1">
              <span className="block break-words">{option.label}</span>
              {option.description !== undefined && <span className="block text-xs font-normal text-muted-foreground">{option.description}</span>}
            </span>
            {isChosen && <Check className="h-4 w-4 shrink-0" aria-hidden="true" />}
          </Pressable>
        );
      }} />
    </div>
  );
}
