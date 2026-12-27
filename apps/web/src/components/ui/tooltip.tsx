"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { TOOLTIP_MOTION } from "./motion";

/** How long the pointer rests on a control before its tooltip shows, in ms. Focus shows it at once. */
export const OPEN_DELAY_MS = 400;

const HasProvider = React.createContext(false);

/** Shares one open delay between every tooltip of the app; mounted once, at the root. */
export function TooltipProvider({ children }: { children: React.ReactNode }) {
  return (
    <HasProvider.Provider value={true}>
      <TooltipPrimitive.Provider delayDuration={OPEN_DELAY_MS}>{children}</TooltipPrimitive.Provider>
    </HasProvider.Provider>
  );
}

/** Text shown in a small popup when a control is hovered or focused from the keyboard. */
export interface TooltipProperties {
  // What to show. Nothing is shown, and the child renders as it is, when this is empty.
  content: string | null | undefined;
  // The one element the tooltip belongs to. It must accept a ref and pointer/focus handlers.
  children: React.ReactElement;
  side?: "top" | "right" | "bottom" | "left";
  // For a child that can have the focus while the content comes or goes: it stays the same element and keeps the focus.
  comesAndGoes?: boolean;
}

/** Keys that move the focus from control to control. */
const FOCUS_KEYS: ReadonlySet<string> = new Set(["Tab", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]);

/**
 * Whether the last thing the user did was move the focus with the keyboard. Focus that a dialog moves
 * on opening or closing must not pop a tooltip: it would cover the dialog and swallow the first Escape.
 */
let movingFocus = false;

if (typeof document !== "undefined") {
  document.addEventListener("keydown", (event) => (movingFocus = FOCUS_KEYS.has(event.key)), true);
  document.addEventListener("pointerdown", () => (movingFocus = false), true);
}

/**
 * The app's one tooltip. Replaces the native `title` on controls, which keyboard and touch users never
 * see. Works without a surrounding provider too, so a component can be rendered on its own.
 */
export function Tooltip({ content, children, side = "bottom", comesAndGoes = false }: TooltipProperties) {
  const provided = React.useContext(HasProvider);
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const [panel, setPanel] = React.useState<HTMLElement | null>(null);
  // Nobody says that it closes when its text goes. It must not come back by itself with the next text.
  if (open && !content) setOpen(false);
  if (!content && !comesAndGoes) return children;
  const changeOpen = (next: boolean) => {
    // The browser draws a panel in its top layer above everything else, so the tooltip has to be in the panel.
    if (next) setPanel(trigger.current?.closest<HTMLElement>("[popover]") ?? null);
    setOpen(next);
  };
  const tooltip = (
    <TooltipPrimitive.Root open={open && Boolean(content)} onOpenChange={changeOpen}>
      <TooltipPrimitive.Trigger
        ref={trigger}
        asChild
        onFocus={(event) => {
          if (!movingFocus) event.preventDefault();
        }}
      >
        {children}
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal container={panel}>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          collisionPadding={8}
          className={`z-[60] max-w-sm whitespace-pre-line break-words rounded-md border bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md ${TOOLTIP_MOTION}`}
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
  return provided ? tooltip : <TooltipProvider>{tooltip}</TooltipProvider>;
}
