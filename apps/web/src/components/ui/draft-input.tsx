"use client";

import * as React from "react";
import { cn } from "@/lib/utilities";

/** Settings of a field that sets its value when the typing is over. */
export interface DraftInputProperties extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type"> {
  value: string;
  /**
   * Called with Enter, on leaving the field, and when the field goes away. Not when the text is the value already.
   *
   * @param value - The text.
   */
  onCommit: (value: string) => void;
  // Marks a value that is not accepted. What is wrong is in the element `aria-describedby` names.
  invalid?: boolean;
}

/**
 * A text field for a value that is of no use half typed, such as a size or a colour code. Escape brings the value back;
 * a second Escape is left to what the field is in.
 *
 * @param props - The value and what to call.
 * @returns The field.
 */
export function DraftInput({ value, onCommit, invalid = false, className, onKeyDown, onBlur, ...properties }: DraftInputProperties) {
  const [draft, setDraft] = React.useState<string>();
  const latest = React.useRef({ value, draft, onCommit });
  latest.current = { value, draft, onCommit };
  // A step from outside, such as with an arrow key, replaces what was typed.
  const [shownValue, setShownValue] = React.useState(value);
  if (shownValue !== value) {
    setShownValue(value);
    setDraft(undefined);
  }

  const commit = React.useCallback(() => {
    const { current } = latest;
    if (current.draft === undefined) return;
    const text = current.draft.trim();
    latest.current = { ...current, draft: undefined };
    setDraft(undefined);
    if (text !== current.value) current.onCommit(text);
  }, []);
  // A press elsewhere can take a popup away before the field in it is left.
  React.useEffect(() => commit, [commit]);

  return (
    <input
      type="text"
      spellCheck={false}
      autoComplete="off"
      aria-invalid={invalid || undefined}
      {...properties}
      value={draft ?? value}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={(event) => {
        commit();
        onBlur?.(event);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
        if (event.key === "Escape" && draft !== undefined) {
          event.stopPropagation();
          event.preventDefault();
          setDraft(undefined);
        }
        const isHandled = event.isDefaultPrevented();
        onKeyDown?.(event);
        // A key the field's owner handles, such as one that steps, replaces what was typed.
        if (!isHandled && event.isDefaultPrevented()) setDraft(undefined);
      }}
      className={cn(
        "h-8 min-w-0 rounded-md border border-input bg-background px-2 text-sm placeholder:text-muted-foreground",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
        "aria-[invalid=true]:border-[hsl(var(--warning))] aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-[hsl(var(--warning))]",
        className
      )}
    />
  );
}
