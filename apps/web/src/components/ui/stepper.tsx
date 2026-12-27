"use client";

import * as React from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "@/lib/utilities";
import { IconButton } from "./button";
import { DraftInput } from "./draft-input";

/** One end of a stepper: the step down or the step up. */
export interface StepperStep {
  // The accessible name, and the tooltip unless `tooltip` says more.
  label: string;
  tooltip?: string;
  // Defaults to a minus for the step down and a plus for the step up.
  icon?: React.ReactElement;
  onStep: () => void;
  // Given when holding the button keeps stepping. Called when it is let go, and after a single press.
  onStepEnd?: () => void;
  // Why it cannot step now, such as being at the end of the range. It stays focusable and says so.
  disabledReason?: string | null | false;
  "data-testid"?: string;
}

/** Settings of a value with a step down and a step up around it. */
export interface StepperProperties {
  decrease: StepperStep;
  increase: StepperStep;
  // The value between the steps: a `StepperValue`, a `StepperInput` for a value that is typed as well, or a `Select` with `frame="joined"` when the values have names.
  children: React.ReactNode;
  // The same heights as buttons, so a stepper lines up with the controls beside it.
  size?: "form" | "toolbar" | "compact";
}

/** How long a button is held before it keeps stepping, and the time between the steps, in ms. */
const HOLD_DELAY_MS = 400;
const HOLD_STEP_MS = 80;

/** What presses of a step's button do: one step for a press, and more while it is held by mouse, finger or key. */
function useHeldStep({ onStep, onStepEnd, disabledReason }: StepperStep) {
  const latest = React.useRef({ onStep, onStepEnd, disabledReason });
  latest.current = { onStep, onStepEnd, disabledReason };
  const timer = React.useRef<ReturnType<typeof setTimeout>>(undefined);
  // Whether the pointer has been down long enough to step by itself, and whether a key is down.
  const held = React.useRef(false);
  const isDown = React.useRef(false);
  const keyDown = React.useRef(false);
  React.useEffect(() => () => clearTimeout(timer.current), []);
  if (onStepEnd === undefined) return { onClick: onStep };

  const repeat = () => {
    if (latest.current.disabledReason) return;
    held.current = true;
    latest.current.onStep();
    timer.current = setTimeout(repeat, HOLD_STEP_MS);
  };
  const release = () => {
    if (!isDown.current) return;
    isDown.current = false;
    clearTimeout(timer.current);
    if (held.current) onStepEnd();
  };
  // Without the click that follows a release on the button. A finger that was lifted leaves it too, before that click.
  const leave = () => {
    if (!isDown.current) return;
    release();
    held.current = false;
  };
  return {
    onPointerDown: (event: React.PointerEvent) => {
      // A second finger on the button begins anew, or the steps of the first would go on for ever.
      release();
      held.current = false;
      // The key that led here can have come up elsewhere.
      keyDown.current = false;
      isDown.current = event.button === 0;
      if (isDown.current) timer.current = setTimeout(repeat, HOLD_DELAY_MS);
    },
    onPointerUp: release,
    onPointerLeave: leave,
    onPointerCancel: leave,
    onKeyDown: () => {
      held.current = false;
      keyDown.current = true;
    },
    onKeyUp: () => {
      keyDown.current = false;
      onStepEnd();
    },
    // The key comes up elsewhere then.
    onBlur: () => {
      if (!keyDown.current) return;
      keyDown.current = false;
      onStepEnd();
    },
    onClick: () => {
      // The click that ends the holding is not one step more.
      if (held.current) {
        held.current = false;
        return;
      }
      onStep();
      // Enter gives one click after another while it is down, and they are over when it comes up.
      if (!keyDown.current) onStepEnd();
    },
  };
}

/** One of a stepper's two buttons. */
function StepButton({ step, icon, size }: { step: StepperStep; icon: React.ReactElement; size: "form" | "toolbar" | "compact" }) {
  const presses = useHeldStep(step);
  return (
    <IconButton
      size={size}
      variant="segment"
      label={step.label}
      tooltip={step.tooltip}
      icon={step.icon ?? icon}
      disabledReason={step.disabledReason}
      data-testid={step["data-testid"]}
      {...presses}
    />
  );
}

/** The frame's height, which the steps and the value fill. */
const HEIGHTS = { form: "h-9", toolbar: "h-8", compact: "h-6" } as const;

/**
 * The app's one control for a value stepped down and up: `− value +` drawn as a single framed control.
 *
 * The frame is a border drawn over its children, so the steps and the value keep the full height and the dividers
 * between them are the value's own sides. Each part is focusable on its own; in a `Toolbar` the arrows move
 * between them like any other control.
 *
 * @param props - The two steps, the value and the size.
 * @returns The framed control.
 */
export function Stepper({ decrease, increase, children, size = "compact" }: StepperProperties) {
  return (
    <div
      className={cn(
        "relative inline-flex shrink-0 items-stretch overflow-hidden rounded-md bg-background",
        // The frame is drawn last, over the parts, so they keep the full height; a positioned part (a select) cannot cover it.
        "after:pointer-events-none after:absolute after:inset-0 after:rounded-md after:border after:border-input after:content-['']",
        HEIGHTS[size]
      )}
    >
      <StepButton step={decrease} icon={<Minus />} size={size} />
      {children}
      <StepButton step={increase} icon={<Plus />} size={size} />
    </div>
  );
}

/** Settings of the number between a stepper's two steps. */
export interface StepperValueProperties {
  // The accessible name, such as "Font size".
  label: string;
  value: number;
  min: number;
  max: number;
  // What is shown and announced, such as "14 px".
  text: string;
  // How far Page Up and Page Down move, against 1 for the arrows.
  largeStep: number;
  /**
   * Sets a new value, always inside `min` and `max`.
   *
   * @param value - The value chosen.
   */
  onChange: (value: number) => void;
  size?: "form" | "toolbar" | "compact";
  "data-testid"?: string;
}

const VALUE_SIZES = { form: "min-w-16 px-3 text-sm", toolbar: "min-w-14 px-2.5 text-sm", compact: "min-w-11 px-2 text-xs" } as const;

/** The keys a toolbar moves its focus with; inside one, Home and End are left to it. */
const ROVING_KEYS = new Set(["Home", "End"]);

/**
 * A number stepped from the keyboard, as the W3C spinbutton pattern describes: ArrowUp and ArrowDown move it by 1,
 * Page Up and Page Down by `largeStep`, Home and End to the ends of the range (except inside a toolbar, whose own
 * Home and End win). It is not typed into, so ArrowLeft and ArrowRight stay free for a toolbar.
 *
 * @param props - The value, its range and its setter.
 * @returns The focusable value.
 */
export function StepperValue({ label, value, min, max, text, largeStep, onChange, size = "compact", "data-testid": testId }: StepperValueProperties) {
  const onKeyDown = (event: React.KeyboardEvent<HTMLSpanElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (ROVING_KEYS.has(event.key) && event.currentTarget.closest("[role='toolbar']") !== null) return;
    const moves: Record<string, number> = {
      ArrowUp: value + 1,
      ArrowDown: value - 1,
      PageUp: value + largeStep,
      PageDown: value - largeStep,
      Home: min,
      End: max,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    const next = Math.min(Math.max(moves[event.key], min), max);
    if (next !== value) onChange(next);
  };
  return (
    <span
      role="spinbutton"
      tabIndex={0}
      aria-label={label}
      aria-valuenow={value}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuetext={text}
      data-testid={testId}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex cursor-default select-none items-center justify-center border-x border-input text-foreground tabular-nums",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        VALUE_SIZES[size]
      )}
    >
      {text}
    </span>
  );
}

/** Settings of a typed value between a stepper's two steps. */
export interface StepperInputProperties {
  // The accessible name, such as "Headings, Level 2, size".
  label: string;
  // The value as text, with its unit, such as "0.5in".
  value: string;
  // The number in it, for assistive tech. Undefined when there is none.
  number?: number;
  /**
   * Steps from a value.
   *
   * @param by - 1 or -1, or ten times as much with Page Up, Page Down or Shift.
   * @param from - The text in the field, which may not have been set yet.
   * @returns Whether there was a number to step from. If not, what was typed stays.
   */
  onStep: (by: number, from: string) => boolean;
  // Called when a key that steps comes up, and on leaving the field.
  onStepEnd: () => void;
  /**
   * Sets what was typed.
   *
   * @param value - The text.
   */
  onCommit: (value: string) => void;
  placeholder?: string;
  // Marks a value that is not accepted. What is wrong is in the element `aria-describedby` names.
  invalid?: boolean;
  // Why it cannot be changed.
  disabledReason?: string | false | null;
  size?: "form" | "toolbar" | "compact";
  "aria-describedby"?: string;
  "data-testid"?: string;
}

const INPUT_SIZES = { form: "h-9 w-24 text-sm", toolbar: "h-8 w-20 text-sm", compact: "h-6 w-16 text-xs" } as const;
const LARGE_STEP = 10;
const STEP_KEYS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowDown: -1, PageUp: LARGE_STEP, PageDown: -LARGE_STEP };

/**
 * A value that is typed as well as stepped, such as a size with its unit. The arrow keys step it, and Enter or leaving
 * the field sets what was typed. It is no control for a toolbar, whose arrow keys have to leave it: use `StepperValue`.
 *
 * @param props - The value and what to call.
 * @returns The field.
 */
export function StepperInput({ value, number, onStep, onStepEnd, onCommit, label, size = "compact", ...properties }: StepperInputProperties) {
  return (
    <DraftInput
      {...properties}
      role="spinbutton"
      aria-label={label}
      aria-valuenow={number}
      aria-valuetext={value === "" ? undefined : value}
      value={value}
      onCommit={onCommit}
      onKeyDown={(event) => {
        if (properties.disabledReason || event.ctrlKey || event.metaKey || event.altKey || !Object.hasOwn(STEP_KEYS, event.key)) return;
        const isLarge = event.shiftKey && Math.abs(STEP_KEYS[event.key]) === 1;
        if (onStep(STEP_KEYS[event.key] * (isLarge ? LARGE_STEP : 1), event.currentTarget.value)) event.preventDefault();
      }}
      onKeyUp={(event) => {
        if (Object.hasOwn(STEP_KEYS, event.key)) onStepEnd();
      }}
      // A key that is still down comes up elsewhere.
      onBlur={onStepEnd}
      className={cn("rounded-none border-y-0 bg-transparent text-center tabular-nums focus-visible:ring-inset", INPUT_SIZES[size])}
    />
  );
}
