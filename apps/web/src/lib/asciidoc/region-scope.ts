import { flatGatingScope } from '@asciidocollab/asciidoc-core';
import { RENDER_INTRINSIC_ATTRIBUTES } from './render-intrinsics';

/** No names unset: the default for a file no includer unsets anything above. */
const NO_UNSETS: ReadonlySet<string> = new Set();

/**
 * The attributes the editor decides the HTML preview's conditional regions with, and resolves `{attr}`
 * references in titles against: the renderer's own attributes and the project's render options, with
 * the file's resolved scope over them. Without the first, an `ifdef::backend-html5[]` region the
 * preview shows would read as skipped, and a `{backend}` title would stay unresolved. The flags
 * Asciidoctor derives from the doctype follow the doctype the scope ends up with, so a `:doctype: book`
 * opens `ifdef::doctype-book[]` and closes `ifdef::doctype-article[]` as the render does.
 *
 * @param scope - The file's resolved scope: what it inherits and sets (lowercase name → value).
 * @param gating - The renderer's attributes with the project's render options over them, as the
 *   project index gives them; the HTML renderer's alone when no index is known.
 * @param unsets - The names the file's includers unset above it, which hide a render option too.
 * @returns A new map, the scope winning where both name an attribute.
 */
export function withRenderGating(
  scope: ReadonlyMap<string, string>,
  gating: ReadonlyMap<string, string> = RENDER_INTRINSIC_ATTRIBUTES,
  unsets: ReadonlySet<string> = NO_UNSETS,
): ReadonlyMap<string, string> {
  const kept = [...gating].filter(([name]) => !unsets.has(name));
  return new Map(flatGatingScope(new Map([...kept, ...scope])));
}
