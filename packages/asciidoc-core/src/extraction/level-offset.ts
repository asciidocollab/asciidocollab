/**
 * How a level offset is written: the `leveloffset=` option of an include and the entry `:leveloffset:`. The include
 * graph and the include assembler take it from here. The single copy shared by the server (@asciidocollab/domain) and
 * the editor (apps/web).
 */
import { LEVELOFFSET_ENTRY_RE } from './grammar';
import type { LineStart } from './paragraph-scope';

/** Parse `leveloffset=+N` / `-N` / `N` from an include directive's attribute list. */
export function parseIncludeLevelOffset(attributes: string): number {
  const match = /leveloffset\s*=\s*([+-]?\d+)/.exec(attributes);
  return match ? Number.parseInt(match[1], 10) : 0;
}

/**
 * Whether an include directive's attribute list contains a `leveloffset=` option.
 * The `leveloffset=` OPTION is include-scoped — Asciidoctor restores the offset after the include.
 * The attribute-form `:leveloffset:` INSIDE the included file is NOT scoped — it persists.
 * This is the single authority for that distinction; callers must not re-check the attribute list.
 *
 * @param attributeList - The raw attribute list string from an `include::target[...]` directive.
 */
export function hasIncludeLevelOffsetOption(attributeList: string): boolean {
  return /leveloffset\s*=/.test(attributeList);
}

/**
 * What an include does to the lines it brings. Asciidoctor puts a `leveloffset=` option in front of them as
 * an entry and a blank line: right under a paragraph line the entry is text and shifts nothing, and the lines
 * start a block all the same. Without the option they go on where the include stands.
 *
 * @param standing - Where the include directive stands.
 * @param attributeList - The directive's attribute list.
 * @returns The shift of the headings brought in, and where the first line stands.
 */
export function includeEffect({ place, isBelowHeader }: LineStart, attributeList: string): { offset: number; start: LineStart } {
  if (!hasIncludeLevelOffsetOption(attributeList)) return { offset: 0, start: { place, isBelowHeader } };
  return { offset: place === 'text' ? 0 : parseIncludeLevelOffset(attributeList), start: { place: 'start', isBelowHeader } };
}

/**
 * Apply one attribute-form `:leveloffset:` entry to a running offset, returning the new offset.
 * `base` is the value an unset/empty entry returns to (the offset inherited at the enclosing
 * include point). A relative `+N`/`-N` shifts the current offset; an absolute `N` replaces it.
 * Returns `current` unchanged when the line is not a `:leveloffset:` entry. Shared with the preview
 * include assembler so its inlined `:leveloffset:` tracking matches this resolution layer exactly.
 */
export function applyLevelOffsetEntry(line: string, current: number, base: number): number {
  const match = LEVELOFFSET_ENTRY_RE.exec(line);
  if (match === null) return current;
  const unset = match[1] === '!' || match[2] === '!';
  return applyLevelOffsetValue(unset ? null : match[3], current, base);
}

/**
 * Apply a `:leveloffset:` attribute VALUE (the document-order event value) to a running offset — the
 * value-based core of {@link applyLevelOffsetEntry}. An unset (`null`) or empty value returns to
 * `base`; a relative `+N`/`-N` shifts `current`; an absolute `N` replaces it. 
 */
function applyLevelOffsetValue(value: string | null, current: number, base: number): number {
  if (value === null || value === '') return base;
  if (value.startsWith('+') || value.startsWith('-')) {
    const delta = Number.parseInt(value, 10);
    return Number.isNaN(delta) ? current : current + delta;
  }
  const absolute = Number.parseInt(value, 10);
  return Number.isNaN(absolute) ? 0 : absolute;
}
