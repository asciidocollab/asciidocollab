"use client";

import * as React from "react";
import { cn } from "@/lib/utilities";
import { Tooltip } from "./tooltip";

/** Settings of a field that sets its value when the typing is over. */
export interface DraftInputProperties extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "value" | "defaultValue" | "onChange" | "type" | "title" | "readOnly" | "disabled"> {
  value: string;
  /**
   * Called with Enter, on leaving the field, and when the field goes away. Not when the text is the value already.
   * It is the function of the moment at which the typing began, so that its owner knows the value the member saw.
   *
   * @param value - The text.
   */
  onCommit: (value: string) => void;
  // Marks a value that is not accepted. What is wrong is in the element `aria-describedby` names.
  invalid?: boolean;
  // Why it cannot be changed. The text can still be read and copied, and the field's tooltip says this.
  disabledReason?: string | false | null;
  // For a text in which spaces at its ends mean something, such as what stands between two names.
  keepsSpaces?: boolean;
}

/**
 * A text field for a value that is of no use half typed, such as a size or a colour code. Escape brings the value back;
 * a second Escape is left to what the field is in.
 *
 * What is typed stays when the value changes meanwhile. While the field cannot be changed it shows the value, and the
 * typed text is back, or set if the field was left, once it can be.
 *
 * @param props - The value and what to call.
 * @returns The field.
 */
export function DraftInput({ value, onCommit, invalid = false, disabledReason, keepsSpaces = false, className, onKeyDown, onBlur, ...properties }: DraftInputProperties) {
  const input = React.useRef<HTMLInputElement>(null);
  const [draft, setDraft] = React.useState<{ text: string; over: string; onCommit: (value: string) => void }>();
  const isFixed = Boolean(disabledReason);
  const latest = React.useRef({ value, draft, keepsSpaces, isFixed });
  latest.current = { value, draft, keepsSpaces, isFixed };

  const commit = React.useCallback(() => {
    const { current } = latest;
    if (current.draft === undefined || current.isFixed) return;
    const { text: typed, over, onCommit: commitTyped } = current.draft;
    const text = current.keepsSpaces ? typed : typed.trim();
    latest.current = { ...current, draft: undefined };
    setDraft(undefined);
    if (text !== current.value && text !== over) commitTyped(text);
  }, []);
  React.useEffect(() => {
    if (!isFixed && document.activeElement !== input.current) commit();
  }, [isFixed, commit]);
  // A press elsewhere can take a popup away before the field in it is left. This is before the effects of what the
  // field is in end, so that its owner still can set the value.
  React.useLayoutEffect(() => commit, [commit]);

  return (
    <Tooltip content={disabledReason || undefined} comesAndGoes>
      <input
        ref={input}
        type="text"
        spellCheck={false}
        autoComplete="off"
        aria-invalid={invalid || undefined}
        {...properties}
        readOnly={isFixed}
        value={isFixed ? value : (draft?.text ?? value)}
        onChange={(event) => {
          const { value: text } = event.target;
          setDraft((now) => ({ over: value, onCommit, ...now, text }));
        }}
        onBlur={(event) => {
          commit();
          onBlur?.(event);
        }}
        onKeyDown={(event) => {
          // The key chooses among the characters offered for what is being typed, and is for nothing else.
          if (event.nativeEvent.isComposing) {
            event.stopPropagation();
            return;
          }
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
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring read-only:cursor-not-allowed read-only:opacity-50",
          "aria-[invalid=true]:border-[hsl(var(--warning))] aria-[invalid=true]:ring-1 aria-[invalid=true]:ring-[hsl(var(--warning))]",
          className
        )}
      />
    </Tooltip>
  );
}
