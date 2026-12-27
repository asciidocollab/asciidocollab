/**
 * @file The colours a theme uses, which a member picks again more often than any other.
 */

import { parseColour, type EffectiveSetting } from '@asciidocollab/shared/theme';
import { isHexColour } from '@/lib/colour/hsv';

/** Two rows in the colour area. */
const MOST_COLOURS = 12;

/**
 * Get the colours to offer beside the colour area.
 *
 * @param settings - The settings of the theme.
 * @returns Six hexadecimal digits each: first what the theme sets itself, then what it takes over, the most used first.
 */
export function themePalette(settings: ReadonlyMap<string, EffectiveSetting>): readonly string[] {
  const uses = new Map<string, number>();
  const own = new Set<string>();
  for (const { fact, value, state } of settings.values()) {
    if (fact.forms[0].kind !== 'colour') continue;
    const colour = parseColour(value);
    if (colour === undefined || !isHexColour(colour)) continue;
    uses.set(colour, (uses.get(colour) ?? 0) + 1);
    if (state === 'defined') own.add(colour);
  }
  const byUse = [...uses.keys()].toSorted((a, b) => (uses.get(b) ?? 0) - (uses.get(a) ?? 0));
  return [...own, ...byUse.filter((colour) => !own.has(colour))].slice(0, MOST_COLOURS);
}
