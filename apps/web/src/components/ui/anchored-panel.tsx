"use client";

import * as React from "react";
import { cn } from "@/lib/utilities";
import { SCROLL_AREA_CLASS } from "./scroll-area";

/** Distance between the button and its panel, and the least distance to the window's edge, in px. */
const GAP = 6;

/** What a panel hangs on: a button, or a place in a text that has no element of its own. */
export type PanelAnchor = Pick<HTMLElement, "getBoundingClientRect" | "contains" | "focus">;

/**
 * Where the panel goes: under its anchor, starting where the anchor does unless that leaves the window. When its
 * content does not fit there and there is more room above, it goes above.
 */
function placeAt(anchor: Pick<DOMRect, "top" | "bottom" | "left">, width: number, height: number): React.CSSProperties {
  const left = Math.max(GAP, Math.min(anchor.left, window.innerWidth - width - GAP));
  const below = window.innerHeight - anchor.bottom - 2 * GAP;
  const above = anchor.top - 2 * GAP;
  // The browser gives an element in the top layer an inset on every side, so the other side is let go.
  if (height > below && above > below) return { left, top: "auto", bottom: window.innerHeight - anchor.top + GAP, maxHeight: Math.max(0, above) };
  return { left, top: anchor.bottom + GAP, bottom: "auto", maxHeight: Math.max(0, below) };
}

function isSamePlace(a: React.CSSProperties, b: React.CSSProperties): boolean {
  return a.left === b.left && a.top === b.top && a.bottom === b.bottom && a.maxHeight === b.maxHeight;
}

/** Props of a panel a button opens below itself. */
export interface AnchoredPanelProperties {
  /** The button that opened it (`opens="panel"`), or another place. The panel hangs on it, and gives the focus back to it. */
  anchor: React.RefObject<PanelAnchor | null>;
  /** What the panel holds, for assistive tech. */
  label: string;
  /** Called when the person closes it: Escape, a press elsewhere, or moving the focus out of it. */
  onClose: () => void;
  /** The content; unlike a menu it may hold text and buttons of any kind. */
  children: React.ReactNode;
  /** `narrow` for one control, such as a colour or a list of words. */
  width?: "wide" | "narrow";
  /** False for a panel that opened by itself under the pointer, which must not take the focus from what the person is at. */
  takesFocus?: boolean;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  "data-testid"?: string;
}

/**
 * A small panel at the button that opened it, for content a menu cannot hold. The focus goes to the element in it with
 * `data-initial-focus`, or to the panel itself. The page stays usable: a press or a Tab elsewhere closes it.
 * Render it only while it is open. Close it before opening a dialog from it, since it is drawn above everything.
 */
export function AnchoredPanel({ anchor, label, onClose, children, width = "wide", takesFocus = true, onPointerEnter, onPointerLeave, "data-testid": testId }: AnchoredPanelProperties) {
  const panel = React.useRef<HTMLDivElement>(null);
  const [place, setPlace] = React.useState<React.CSSProperties>({});
  const close = React.useRef(onClose);
  close.current = onClose;

  const update = React.useCallback(() => {
    const element = panel.current;
    if (element === null || anchor.current === null) return;
    const next = placeAt(anchor.current.getBoundingClientRect(), element.offsetWidth, element.scrollHeight);
    setPlace((now) => (isSamePlace(now, next) ? now : next));
  }, [anchor]);
  React.useLayoutEffect(() => {
    const element = panel.current;
    if (element === null) return;
    // The top layer is the one place no ancestor can clip. jsdom has none.
    if ("showPopover" in element) element.showPopover();
    const onPress = (event: PointerEvent) => {
      const pressed = event.target;
      // The button toggles the panel itself.
      if (pressed instanceof Node && !element.contains(pressed) && anchor.current?.contains(pressed) !== true) close.current();
    };
    window.addEventListener("resize", update);
    // What it hangs on moves when anything around it scrolls.
    document.addEventListener("scroll", update, true);
    document.addEventListener("pointerdown", onPress, true);
    return () => {
      window.removeEventListener("resize", update);
      document.removeEventListener("scroll", update, true);
      document.removeEventListener("pointerdown", onPress, true);
    };
  }, [anchor, update]);
  // What it hangs on moves too when the page around it is drawn again, as with a new line in a text. So this runs each time.
  React.useLayoutEffect(update);
  React.useLayoutEffect(() => {
    // Once it is in place, so that nothing scrolls to where it was before.
    if (takesFocus) (panel.current?.querySelector<HTMLElement>("[data-initial-focus]") ?? panel.current)?.focus({ preventScroll: true });
  }, [takesFocus]);

  return (
    <div
      ref={panel}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      popover="manual"
      data-testid={testId}
      style={place}
      onKeyDown={(event) => {
        // A list that was open in it has taken the key already, to close itself.
        if (event.key !== "Escape" || event.defaultPrevented) return;
        event.preventDefault();
        event.stopPropagation();
        anchor.current?.focus();
        onClose();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        // Nothing takes the focus when the window itself loses it, or when a pressed button goes away.
        if (next !== null && !event.currentTarget.contains(next) && anchor.current?.contains(next) !== true) onClose();
      }}
      className={cn(
        SCROLL_AREA_CLASS,
        // An open list in it turns the pointer off for the whole page, and a press here is to close only the list.
        "pointer-events-auto fixed m-0 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border bg-popover p-0 text-sm text-popover-foreground shadow-md focus:outline-none",
        width === "wide" ? "w-96" : "w-72"
      )}
    >
      {children}
    </div>
  );
}
