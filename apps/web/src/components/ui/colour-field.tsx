"use client";

import * as React from "react";
import { Ban, Calculator, TriangleAlert } from "lucide-react";
import { useAdjustment } from "@/hooks/use-adjustment";
import { isHexColour } from "@/lib/colour/hsv";
import { cn } from "@/lib/utilities";
import { AnchoredPanel } from "./anchored-panel";
import { Button } from "./button";
import { ColourArea } from "./colour-area";
import { DraftInput } from "./draft-input";
import { Pressable } from "./pressable";

/** What a colour field stands at. */
export type ColourState =
  /** A colour of six hexadecimal digits. */
  | { readonly kind: "colour"; readonly colour: string }
  /** A colour for a printing press, with about the look it has. */
  | { readonly kind: "print"; readonly colour: string }
  /** No colour, by choice. */
  | { readonly kind: "none" }
  /** Nothing has been set. */
  | { readonly kind: "unset" }
  /** A text that is no colour. */
  | { readonly kind: "not-accepted" }
  /** A calculation, with the colour it comes to when that is known. */
  | { readonly kind: "calculated"; readonly colour?: string };

/** Settings of a colour. */
export interface ColourFieldProperties {
  // The accessible name, such as "Headings, Level 2, colour".
  label: string;
  state: ColourState;
  // What the code field shows, such as "1A4E8A" or a text that is no colour.
  text: string;
  /**
   * Sets a colour that was picked.
   *
   * @param colour - Six hexadecimal digits.
   * @param adjustment - The same for every colour of one movement, so that they can be undone together.
   */
  onPick: (colour: string, adjustment: symbol) => void;
  /**
   * Sets what was typed.
   *
   * @param typed - A code, or any other text.
   */
  onText: (typed: string) => void;
  // Given where a colour can be left out.
  onNone?: () => void;
  // Colours to pick with one press.
  swatches?: () => readonly string[];
  // Shows the colour area at once, for a field that is in a popup already.
  open?: boolean;
  // Why it cannot be changed.
  disabledReason?: string | false | null;
  "aria-describedby"?: string;
}

const STATE_WORDS = { colour: "", print: "print colour", none: "none", unset: "not set", "not-accepted": "not a colour", calculated: "calculated" } as const;
const STATE_ICONS = { print: null, none: Ban, unset: null, "not-accepted": TriangleAlert, calculated: Calculator } as const;

const SWATCH = "flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-input bg-background text-muted-foreground";

/** The colour to paint. The text of a file never gets into a style by any other way. */
function paintedColour(state: ColourState): string | undefined {
  const colour = "colour" in state ? state.colour : undefined;
  return colour !== undefined && isHexColour(colour) ? colour : undefined;
}

/**
 * A colour with a swatch, a field for its code, and an area to pick it in that opens with one press on the swatch.
 *
 * While a colour is dragged only the field follows; the value is set when the drag ends or holds still.
 *
 * @param props - The colour and what to call.
 * @returns The swatch, the code and "None" in one row, with the area under it while `open` is set.
 */
export function ColourField({ label, state, text, onPick, onText, onNone, swatches, open = false, disabledReason, "aria-describedby": describedBy }: ColourFieldProperties) {
  const swatch = React.useRef<HTMLButtonElement>(null);
  const [picking, setPicking] = React.useState(false);
  // The area does not come back by itself, with the focus, when the colour can be changed again.
  if (picking && disabledReason) setPicking(false);
  const { pending, adjust, end } = useAdjustment(onPick);
  const shown: ColourState = pending === undefined ? state : { kind: "colour", colour: pending };
  const colour = paintedColour(shown);
  const Icon = shown.kind === "colour" ? null : STATE_ICONS[shown.kind];
  const icon = Icon !== null && colour === undefined && <Icon className="h-4 w-4" aria-hidden="true" />;
  const paint = colour === undefined ? undefined : { background: `#${colour}` };
  const words = shown.kind === "colour" ? shown.colour : STATE_WORDS[shown.kind];
  const area = <ColourArea label={label} value={colour} swatches={swatches} onChange={adjust} onChangeEnd={end} />;

  return (
    <div className={cn("min-w-0", open && "space-y-3")}>
      <div className="flex min-w-0 items-center gap-1.5">
        {open || disabledReason ? (
          <span role="img" aria-label={`${label}: ${words}`} className={SWATCH} style={paint}>
            {icon}
          </span>
        ) : (
          <Pressable
            ref={swatch}
            aria-label={`${label}: ${words}. Pick a colour`}
            aria-haspopup="dialog"
            aria-expanded={picking}
            tooltip="Pick a colour"
            onClick={() => setPicking(!picking)}
            className={SWATCH}
            style={paint}
          >
            {icon}
          </Pressable>
        )}
        <DraftInput
          aria-label={`${label}, code`}
          aria-describedby={describedBy}
          value={pending ?? text}
          onCommit={onText}
          placeholder="Not set"
          invalid={shown.kind === "not-accepted"}
          disabledReason={disabledReason}
          className={cn("w-full flex-1 font-mono text-xs", colour !== undefined && shown.kind === "colour" && "uppercase")}
        />
        {onNone !== undefined && shown.kind !== "none" && (
          <Button size="toolbar" variant="ghost" tooltip="Use no colour here" disabledReason={disabledReason} onClick={onNone}>
            None
          </Button>
        )}
      </div>
      {open && !disabledReason && area}
      {picking && !open && !disabledReason && (
        <AnchoredPanel anchor={swatch} label={`${label}: pick a colour`} width="narrow" onClose={() => setPicking(false)}>
          <div className="p-3">{area}</div>
        </AnchoredPanel>
      )}
    </div>
  );
}
