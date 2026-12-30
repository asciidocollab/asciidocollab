/**
 * Post-process a mermaid-rendered SVG so the downstream PDF renderer (prawn-svg, inside the Ruby wasm
 * engine) draws its labels and colours correctly.
 *
 * This is a pure string transform (no DOM), so it runs identically on every path the mermaid shim takes:
 * the browser main-thread pre-pass, a worker, and the Node parity harness. It runs only on the PDF path
 * (the shim); the on-screen preview keeps mermaid's native output untouched.
 */

import { ANCHORED_TEXT_OPEN_RE, LABEL_LINK_RE, POSITIONED_LINE_RE, STYLED_BASELINE_RE, STYLED_LINE_RE, STYLE_OR_TAG_RE, TEXT_ELEMENT_RE } from './bounded-svg-patterns';

/** A tag of a line with its attributes, or the text between two tags. */
const LINE_PART_RE = /<tspan([^<>]*)>|<\/tspan>|([^<]+)/g;

/** Writes raised or lowered text with its mark, in brackets where it would run into what follows. */
function shifted(mark: string, text: string, next: string): string {
  const alone = /^\p{N}+$/u.test(text) ? !/^\p{N}/u.test(next) : /^\p{L}+$/u.test(text) && !/^\p{L}/u.test(next);
  return alone ? mark + text : `${mark}(${text})`;
}

/**
 * The text of a line in several parts, with a blank where they are moved apart. A superscript is written as
 * in `10^6` and a subscript as in `H_2O`: as plain digits they would say something else.
 */
function textOf(parts: string): string {
  const runs: { mark: string; text: string }[] = [];
  let mark = '';
  for (const [, attributes, text] of parts.matchAll(LINE_PART_RE)) {
    if (attributes !== undefined) {
      if (attributes.startsWith(' dx=')) runs.push({ mark: '', text: ' ' });
      const shift = /(?<= dy=")[^"]*/.exec(attributes)?.[0];
      if (!attributes.includes(' font-size=')) mark = '';
      else if (shift) mark = shift.startsWith('-') ? '^' : '_';
    }
    if (text === undefined) continue;
    const last = runs.at(-1);
    if (last?.mark === mark) last.text += text;
    else runs.push({ mark, text });
  }
  return runs.map((run, index) => (run.mark ? shifted(run.mark, run.text, runs[index + 1]?.text ?? '') : run.text)).join('');
}

/** Writes each line of a label as one run of text, without the styles inside it. */
function joinRuns(element: string): string {
  return element
    .replace(POSITIONED_LINE_RE, (_element, open: string, parts: string, close: string) => open + textOf(parts) + close)
    .replaceAll(
      STYLED_LINE_RE,
      (line, position: string) => `<tspan${position}>${textOf(line)}</tspan>`,
    );
}

/**
 * Write the labels in the few forms prawn-svg reads. It leaves out what is inside a link in a text, so the
 * words of a link are written without it. And where mermaid gives every change of style in a line, such as
 * a bold word, a tspan of its own, a browser sets those one after the other, but prawn-svg centres each on
 * the same point and the words lie on top of each other; such a line loses its styles and stays readable.
 *
 * @param svg - The mermaid-rendered SVG markup.
 * @returns The SVG with labels that read in the PDF as they do in the preview.
 */
export function plainLabels(svg: string): string {
  return svg.replaceAll(TEXT_ELEMENT_RE, (element) => {
    const text = element.replaceAll(LABEL_LINK_RE, '');
    return ANCHORED_TEXT_OPEN_RE.test(text) ? joinRuns(text) : text;
  });
}

/** How far each baseline moves a text down from its position, in font sizes, by the measures of Helvetica and Arimo. */
const BASELINE_SHIFTS: ReadonlyMap<string, string> = new Map([
  ['middle', '0.26em'],
  ['central', '0.347em'],
  ['hanging', '0.724em'],
  ['text-before-edge', '0.905em'],
]);

/** What is between the brackets of a tag. */
const TAG_RE = /<([^<>]*)>/g;

/** A baseline in a tag, as an attribute. One in its style goes before it. */
const BASELINE_ATTRIBUTE_RE = /\sdominant-baseline="([^"]*)"/;

/**
 * Writes the baseline of each text as a move of the text. Prawn-svg knows only `middle`, which it moves by the
 * same distance whatever the size of the text; it draws any other as if there were none, so a name that is
 * centred in its box came out too high. Mermaid writes no baseline in a style sheet, and none is read there.
 *
 * @param svg - The mermaid-rendered SVG markup.
 * @returns The SVG with every text where the preview has it.
 */
export function placeBaselines(svg: string): string {
  if (!svg.includes('dominant-baseline')) return svg;
  const shifts: (string | undefined)[] = [];
  return svg.replaceAll(TAG_RE, (tag, written: string) => {
    if (written.startsWith('/')) {
      shifts.pop();
      return tag;
    }
    const own = STYLED_BASELINE_RE.exec(written) ?? BASELINE_ATTRIBUTE_RE.exec(written);
    const shift = own === null ? shifts.at(-1) : BASELINE_SHIFTS.get(own[1]);
    if (!written.endsWith('/')) shifts.push(shift);
    if (shift === undefined) return tag;
    const rest = written.replace(STYLED_BASELINE_RE, '').replace(BASELINE_ATTRIBUTE_RE, '');
    const isPlaced = /^text\b/.test(rest) || (/^tspan\b/.test(rest) && rest.includes(' y="'));
    return `<${isPlaced ? rest.replace(/^\w+/, (name) => `${name} dy="${shift}"`) : rest}>`;
  });
}

/**
 * A fill or stroke written in CSS with a colour function prawn-svg cannot read (`fill:rgba(…)`, maybe
 * `!important`), in a `<style>` element or a `style` attribute.
 */
const CSS_PAINT_RE = /(?<![\w-])(fill|stroke)(:[ \t]*)(rgba|hsla?)\(([^()]*)\)([ \t]*!important)?/g;

/** A fill attribute written with such a colour function, and its own opacity attribute. */
const FILL_ATTRIBUTE_RE = /(?<=\s)fill="(rgba|hsla?)\(([^()]*)\)"/;
const FILL_OPACITY_ATTRIBUTE_RE = /(?<=\s)fill-opacity="([^"]*)"/;

/** A stroke attribute written with such a colour function, and its own opacity attribute. */
const STROKE_ATTRIBUTE_RE = /(?<=\s)stroke="(rgba|hsla?)\(([^()]*)\)"/;
const STROKE_OPACITY_ATTRIBUTE_RE = /(?<=\s)stroke-opacity="([^"]*)"/;

/** Any other colour written with such a function. */
const COLOR_FUNCTION_RE = /\b(rgba|hsla?)\(([^()]*)\)/g;

/** A fill or stroke that paints nothing, which prawn-svg knows only as `none`. */
const TRANSPARENT_PAINT_RE = /(?<![\w-])(fill|stroke)(="|:[ \t]*)transparent\b/g;

/** A colour in hexadecimal digits that has an alpha of its own, in one or two digits. */
const HEX_ALPHA_RE = /(?<=\b(?:fill|stroke|color)(?:="|:[ \t]*))#([\da-f]{8}|[\da-f]{4})\b/gi;

/** A colour as `#rrggbb` and the alpha it was written with (1 when none). */
interface ReadColor {
  readonly hex: string;
  readonly alpha: number;
}

/** Clamps a value to the range from 0 to 1. */
function unit(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Writes three channels between 0 and 255 as `#rrggbb`. */
function toHex(channels: readonly number[]): string {
  return `#${channels.map((channel) => Math.round(Math.min(255, Math.max(0, channel))).toString(16).padStart(2, '0')).join('')}`;
}

/** The red, green and blue channels of an HSL colour, from 0 to 255. */
function hslChannels(hue: number, saturation: number, lightness: number): number[] {
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (offset: number): number => {
    const position = (((offset + hue / 30) % 12) + 12) % 12;
    return 255 * (lightness - reach * Math.max(-1, Math.min(position - 3, 9 - position, 1)));
  };
  return [channel(0), channel(8), channel(4)];
}

/**
 * Reads `rgba(r, g, b, a)`, `hsl(h, s%, l%)` or `hsla(h, s%, l%, a)` with plain numbers; an alpha may
 * be a fraction or a percentage.
 *
 * @returns The colour, or null for anything else (a `var(…)`, a missing argument).
 */
function readColor(name: string, list: string): ReadColor | null {
  const parts = list.split(',').map((part) => part.trim());
  if (parts.length !== (name === 'hsl' ? 3 : 4)) return null;
  const numbers = parts.map((part) => Number.parseFloat(part));
  if (numbers.some((value) => Number.isNaN(value))) return null;
  const alpha = parts.length === 4 ? unit(parts[3].endsWith('%') ? numbers[3] / 100 : numbers[3]) : 1;
  const channels = name === 'rgba' ? numbers.slice(0, 3) : hslChannels(numbers[0], numbers[1] / 100, numbers[2] / 100);
  return { hex: toHex(channels), alpha };
}

/**
 * Write mermaid's `rgba(…)`, `hsl(…)`, `hsla(…)` and `#rrggbbaa` colours as `#rrggbb` for the exported PDF, and
 * `transparent` as `none`.
 *
 * Prawn-svg reads none of these forms and paints a colour it cannot read black, so the pale box behind
 * the text on an arrow came out black with the text hidden in it. A translucent fill or stroke keeps its
 * transparency as `fill-opacity` or `stroke-opacity`, which prawn-svg reads, so what lies under it
 * still shows; any other translucent colour becomes what it looks like over the white page. A colour
 * that does not parse is left as it is, and so is a colour a label's text names.
 *
 * @param svg - The mermaid-rendered SVG markup.
 * @returns The SVG with those colours in hexadecimal.
 */
export function solidifyMermaidColors(svg: string): string {
  return svg.replaceAll(STYLE_OR_TAG_RE, solidifyColorsIn);
}

/**
 * Writes one paint attribute's colour as hex, its alpha as the matching opacity attribute: multiplied
 * into the one the tag already has, since a second attribute of the same name is an XML error.
 */
function solidifyPaintAttribute(tag: string, property: string, paint: RegExp, opacity: RegExp): string {
  const match = paint.exec(tag);
  const color = match === null ? null : readColor(match[1], match[2]);
  if (match === null || color === null) return tag;
  const existing = opacity.exec(tag);
  if (existing === null) return tag.replace(paint, `${property}="${color.hex}" ${property}-opacity="${color.alpha}"`);
  const prior = Number.parseFloat(existing[1]);
  const combined = Number.isNaN(prior) ? color.alpha : unit(prior) * color.alpha;
  return tag.replace(paint, `${property}="${color.hex}"`).replace(opacity, `${property}-opacity="${combined}"`);
}

/** Writes the digits of a colour such as `#ff000080` as `rgba(…)`. */
function spellOut(digits: string): string {
  const pairs = digits.length === 4 ? [...digits].map((digit) => digit + digit) : (digits.match(/../g) ?? []);
  const [red, green, blue, alpha] = pairs.map((pair) => Number.parseInt(pair, 16));
  return `rgba(${red}, ${green}, ${blue}, ${Number((alpha / 255).toFixed(3))})`;
}

/** Writes the colours of one `<style>` element or tag as `#rrggbb`. */
function solidifyColorsIn(written: string): string {
  const markup = written
    .replaceAll(TRANSPARENT_PAINT_RE, '$1$2none')
    .replaceAll(HEX_ALPHA_RE, (_color, digits: string) => spellOut(digits));
  const css = markup.replaceAll(CSS_PAINT_RE, (paint, property: string, separator: string, name: string, list: string, important: string | undefined) => {
    const color = readColor(name, list);
    if (color === null) return paint;
    const flag = important ?? '';
    if (name === 'hsl') return `${property}${separator}${color.hex}${flag}`;
    return `${property}${separator}${color.hex}${flag};${property}-opacity:${color.alpha}${flag}`;
  });
  const painted = markup.startsWith('<style')
    ? css
    : solidifyPaintAttribute(
      solidifyPaintAttribute(css, 'fill', FILL_ATTRIBUTE_RE, FILL_OPACITY_ATTRIBUTE_RE),
      'stroke',
      STROKE_ATTRIBUTE_RE,
      STROKE_OPACITY_ATTRIBUTE_RE,
    );
  return painted.replaceAll(COLOR_FUNCTION_RE, (paint, name: string, list: string) => {
    const color = readColor(name, list);
    if (color === null) return paint;
    if (color.alpha === 1) return color.hex;
    const channels = [1, 3, 5].map((start) => Number.parseInt(color.hex.slice(start, start + 2), 16));
    return toHex(channels.map((channel) => channel * color.alpha + 255 * (1 - color.alpha)));
  });
}
