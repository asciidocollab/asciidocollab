/**
 * @file The patterns the SVG post-processing shims run over a diagram or formula the browser just drew.
 * Their worst case is polynomial, which the ReDoS check refuses, but their input is never an unbounded
 * stream: it is one MathJax formula's SVG, or one already-isolated mermaid diagram's SVG, produced in
 * this worker. They live here, apart from the code that uses them, so eslint.config.js can exempt this
 * one file from that check and every other pattern in the shims stays under it.
 */

// Matches the root `<svg>`'s `ex`-based width/height (MathJax emits them adjacent, width then height).
// The scanned input is our own MathJax-produced SVG (bounded), never an attacker-controlled stream, so
// the lazy `[^>]*?` before the dimensions cannot be driven into pathological backtracking here.
export const ROOT_SVG_EX_SIZE_RE = /(<svg\b[^>]*?)\swidth="([\d.]+)ex"\s+height="([\d.]+)ex"/;

/**
 * Any SVG shape element MathJax may draw a real (non-zero-width) stroke with — the enclosure/strike
 * primitives of `menclose`/`\boxed`/`\cancel` (`rect`, `line`, `path`, …). Matched as a whole opening tag
 * so its attributes can be inspected. The scanned input is our own MathJax-produced SVG (bounded), so the
 * `[^>]*` runs cannot be driven into pathological backtracking.
 */
export const STROKE_WIDTH_ELEMENT_RE = /<(rect|line|path|ellipse|circle|polyline|polygon)\b[^>]*\bstroke-width="([^"]+)"[^>]*>/g;

// Matches the root `<svg>` open tag. The scanned input is our own MathJax-produced SVG (bounded), never
// an attacker-controlled stream, so the `[^>]*` run cannot be driven into pathological backtracking.
export const SVG_ROOT_OPEN_RE = /(<svg\b[^>]*>)/;

/**
 * Matches one `<text>` element with something in it. The text of a label is escaped, so the first
 * `</text>` closes it; an empty label is a `<text/>`, which has none.
 */
export const TEXT_ELEMENT_RE = /<text\b[^>]*(?<!\/)>[\S\s]*?<\/text>/g;

/** Matches the opening tag of a text that is centred on its position, or ends there. */
export const ANCHORED_TEXT_OPEN_RE = /^<text\b[^>]*\btext-anchor="(?:middle|end)"/;

/** Matches a text that has its position itself, and only tspans without one: a line in several parts. */
export const POSITIONED_LINE_RE = /^(<text\b[^>]* x="[^>]*>)((?:[^<]|<tspan(?! x=)[^<>]*>|<\/tspan>)*)(<\/text>)$/;

/** Matches what a link adds around the words of a label: its tags, and a title with the tip it shows. */
export const LABEL_LINK_RE = /<\/?a\b[^<>]*>|<title>[^<]*<\/title>/g;

/**
 * Matches one line of a mermaid label that is written in several styles: a tspan with a position, and the
 * tspans without one that go on where it ends. Each holds text only, so a match stays inside its line.
 */
export const STYLED_LINE_RE = /<tspan( x="[^"]*" y="[^"]*")[^>]*>[^<]*<\/tspan>(?:<tspan(?! x=)[^>]*>[^<]*<\/tspan>)+/g;

/** Matches a baseline in the style of a tag. */
export const STYLED_BASELINE_RE = /(?<=\sstyle="[^"]*)(?<![\w-])dominant-baseline:\s*([\w-]+)/;

/**
 * Matches the places a mermaid SVG writes colours: a whole `<style>` element (mermaid's CSS holds no
 * `<`), or a single tag with its attributes. Label text between tags is never matched, so a colour a
 * label merely names stays as written. Bounded input, as above.
 */
export const STYLE_OR_TAG_RE = /<style\b[^>]*>[^<]*<\/style>|<[^>]*>/g;
