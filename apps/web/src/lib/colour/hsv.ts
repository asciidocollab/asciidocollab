/**
 * @file Colours as a person picks them: which colour, how strong and how bright.
 */

import { numberValue } from '@asciidocollab/shared/theme';

/** A colour by its hue in degrees (0 to 360) and its strength and brightness (0 to 1). */
export interface Hsv {
  /** Place on the colour wheel, in degrees. */
  readonly hue: number;
  /** From grey (0) to the pure colour (1). */
  readonly strength: number;
  /** From black (0) to full light (1). */
  readonly brightness: number;
}

const HEX_COLOUR = /^[\da-f]{6}$/i;
const SEXTANT = 60;
const CHANNEL_MAX = 255;

/**
 * Whether a text is a colour of six hexadecimal digits, and so safe to paint with.
 *
 * @param text - Any text.
 * @returns Whether it can follow a `#` in a style.
 */
export function isHexColour(text: string): boolean {
  return HEX_COLOUR.test(text);
}

/**
 * Take a colour apart.
 *
 * @param colour - Six hexadecimal digits.
 * @returns Its hue, strength and brightness. Grey has no hue and gets 0.
 */
export function hexToHsv(colour: string): Hsv {
  const [red, green, blue] = [0, 2, 4].map((at) => Number.parseInt(colour.slice(at, at + 2), 16) / CHANNEL_MAX);
  const brightness = Math.max(red, green, blue);
  const range = brightness - Math.min(red, green, blue);
  if (range === 0) return { hue: 0, strength: 0, brightness };
  let sextant = (red - green) / range + 4;
  if (brightness === red) sextant = ((green - blue) / range + 6) % 6;
  else if (brightness === green) sextant = (blue - red) / range + 2;
  return { hue: sextant * SEXTANT, strength: range / brightness, brightness };
}

/**
 * Put a colour together.
 *
 * @param colour - Its hue, strength and brightness.
 * @returns Six hexadecimal digits, in capitals.
 */
export function hsvToHex({ hue, strength, brightness }: Hsv): string {
  return [5, 3, 1]
    .map((channel) => {
      const place = (channel + hue / SEXTANT) % 6;
      const value = brightness * (1 - strength * Math.max(0, Math.min(place, 4 - place, 1)));
      return Math.round(value * CHANNEL_MAX).toString(16).padStart(2, '0');
    })
    .join('')
    .toUpperCase();
}

/**
 * Get how much of an ink a print colour has.
 *
 * @param ink - An amount from 0 to 100 with or without a percent sign, or a number up to 1.
 * @returns From 0 to 1, more for an amount above 100, or NaN for something else.
 */
export function inkShare(ink: unknown): number {
  const amount = numberValue(ink);
  // The renderer takes a plain number up to 1 for a share of the whole.
  return amount !== undefined && amount <= 1 ? amount : Number.parseFloat(String(ink)) / 100;
}

/**
 * Put a print colour on a screen, about as it will look on paper. The real look depends on the press.
 *
 * @param inks - Cyan, magenta, yellow and black, from 0 to 100 with or without a percent sign, or as numbers up to 1.
 * @returns Six hexadecimal digits, or `undefined` for anything but four such amounts.
 */
export function printColour(inks: unknown): string | undefined {
  if (!Array.isArray(inks) || inks.length !== 4) return undefined;
  const shares = inks.map((ink) => Math.min(1, Math.max(0, inkShare(ink))));
  if (shares.some((share) => Number.isNaN(share))) return undefined;
  const black = shares[3];
  return shares
    .slice(0, 3)
    .map((share) => Math.round(CHANNEL_MAX * (1 - share) * (1 - black)).toString(16).padStart(2, '0'))
    .join('')
    .toUpperCase();
}
