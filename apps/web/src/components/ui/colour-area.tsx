"use client";

import * as React from "react";
import { hexToHsv, hsvToHex, type Hsv } from "@/lib/colour/hsv";
import { Pressable } from "./pressable";

/** Settings of the colour area. */
export interface ColourAreaProperties {
  // Said before the name of each part, such as "Headings, Level 2, colour".
  label: string;
  // Six hexadecimal digits, or undefined when there is no colour yet.
  value: string | undefined;
  // Colours to pick with one press, such as those already in use. Six hexadecimal digits each.
  swatches?: () => readonly string[];
  /**
   * Called for every colour of a movement.
   *
   * @param colour - Six hexadecimal digits.
   */
  onChange: (colour: string) => void;
  // Called when a drag, a held key or a press on a swatch is over.
  onChangeEnd: () => void;
}

/** What a movement starts from when there is no colour yet: a blue that is neither pale nor dark. */
const START = "4A90C2";
/** How far an arrow key moves, and how far with Shift. */
const STEP = { share: 0.01, hue: 1 } as const;
const LARGE_STEP = 10;
/** The last hue before the bar starts over with red. */
const LAST_HUE = 359;

const HANDLE = "pointer-events-none absolute h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_0_0_1px_rgb(0_0_0/0.5)]";
const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

const share = (value: number): number => Math.min(1, Math.max(0, value));
const percent = (value: number): string => `${Math.round(value * 100)}%`;

/** Where in an element a pointer is, from 0 to 1 in each direction. */
function placeIn(event: React.PointerEvent<HTMLElement>): { x: number; y: number } {
  const box = event.currentTarget.getBoundingClientRect();
  return { x: share((event.clientX - box.left) / box.width), y: share((event.clientY - box.top) / box.height) };
}

/** Handlers for an element that is dragged in. */
function dragHandlers(move: (place: { x: number; y: number }) => void, end: () => void) {
  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      move(placeIn(event));
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(placeIn(event));
    },
    onPointerUp: end,
    onPointerCancel: end,
  };
}

/**
 * Picks a colour: an area for strength and brightness, a bar for the hue, and colours to choose at once.
 *
 * Both parts move with the arrow keys, and ten times as far with Shift. The hue is remembered while the colour is
 * grey or black, which has none, so that moving back to a strong colour gives the same one.
 *
 * @param props - The colour, the swatches and what to call.
 * @returns The two parts with the swatches below them.
 */
export function ColourArea({ label, value, swatches, onChange, onChangeEnd }: ColourAreaProperties) {
  const offered = swatches?.() ?? [];
  const [picked, setPicked] = React.useState(() => hexToHsv(value ?? START));
  const shown = React.useRef(value);
  if (value !== undefined && value.toUpperCase() !== hsvToHex(picked) && value !== shown.current) {
    // Somebody else changed the colour. A grey has no hue, so the one before it stays.
    const next = hexToHsv(value);
    setPicked(next.strength === 0 ? { ...next, hue: picked.hue } : next);
  }
  shown.current = value;
  // The colour as it is after the last movement, which can come before the area is drawn with it.
  const latest = React.useRef(value);
  latest.current = value;

  const pick = (next: Hsv) => {
    setPicked(next);
    const colour = hsvToHex(next);
    // At the end of a part, or along the hues of a grey, the colour stays and is no choice.
    if (colour === latest.current?.toUpperCase()) return;
    latest.current = colour;
    onChange(colour);
  };
  const { hue, strength, brightness } = picked;
  const isKeyDown = React.useRef(false);
  const onKeys = (moves: (by: number) => Record<string, Hsv>) => ({
    onKeyDown: (event: React.KeyboardEvent) => {
      const next = moves(event.shiftKey ? LARGE_STEP : 1);
      if (event.ctrlKey || event.metaKey || event.altKey || !Object.hasOwn(next, event.key)) return;
      event.preventDefault();
      isKeyDown.current = true;
      pick(next[event.key]);
    },
    onKeyUp: (event: React.KeyboardEvent) => {
      if (!event.key.startsWith("Arrow")) return;
      isKeyDown.current = false;
      onChangeEnd();
    },
    // The key comes up elsewhere then. Without one, a drag in the other part can have begun, and that goes on.
    onBlur: () => {
      if (!isKeyDown.current) return;
      isKeyDown.current = false;
      onChangeEnd();
    },
  });

  return (
    <div className="space-y-3">
      <div
        role="slider"
        tabIndex={0}
        data-initial-focus=""
        aria-label={`${label}: strength and brightness`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(strength * 100)}
        aria-valuetext={`Strength ${percent(strength)}, brightness ${percent(brightness)}`}
        {...dragHandlers(({ x, y }) => pick({ hue, strength: x, brightness: 1 - y }), onChangeEnd)}
        {...onKeys((by) => ({
          ArrowLeft: { hue, strength: share(strength - by * STEP.share), brightness },
          ArrowRight: { hue, strength: share(strength + by * STEP.share), brightness },
          ArrowDown: { hue, strength, brightness: share(brightness - by * STEP.share) },
          ArrowUp: { hue, strength, brightness: share(brightness + by * STEP.share) },
        }))}
        className={`relative h-32 cursor-crosshair touch-none rounded-md ${FOCUS}`}
        style={{ background: `linear-gradient(to top, black, transparent), linear-gradient(to right, white, hsl(${hue} 100% 50%))` }}
      >
        <span className={HANDLE} style={{ left: percent(strength), top: percent(1 - brightness), background: `#${hsvToHex(picked)}` }} />
      </div>
      <div
        role="slider"
        tabIndex={0}
        aria-label={`${label}: hue`}
        aria-valuemin={0}
        aria-valuemax={LAST_HUE}
        aria-valuenow={Math.round(hue)}
        aria-valuetext={`${Math.round(hue)} degrees`}
        {...dragHandlers(({ x }) => pick({ hue: x * LAST_HUE, strength, brightness }), onChangeEnd)}
        {...onKeys((by) => {
          const lower = { hue: Math.max(0, hue - by * STEP.hue), strength, brightness };
          const higher = { hue: Math.min(LAST_HUE, hue + by * STEP.hue), strength, brightness };
          return { ArrowLeft: lower, ArrowDown: lower, ArrowRight: higher, ArrowUp: higher };
        })}
        className={`relative h-3 cursor-pointer touch-none rounded-full ${FOCUS}`}
        style={{ background: "linear-gradient(to right, red, yellow, lime, cyan, blue, magenta, red)" }}
      >
        <span className={`${HANDLE} top-1/2`} style={{ left: percent(hue / LAST_HUE), background: `hsl(${hue} 100% 50%)` }} />
      </div>
      {offered.length > 0 && (
        <div role="group" aria-label="Colours in this theme" className="flex flex-wrap gap-1.5">
          {offered.map((colour) => (
            <Pressable
              key={colour}
              tooltip={colour}
              aria-label={`Use ${colour}`}
              className="h-6 w-6 rounded border border-input"
              style={{ background: `#${colour}` }}
              onClick={() => {
                setPicked(hexToHsv(colour));
                onChange(colour);
                onChangeEnd();
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
