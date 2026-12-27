/**
 * @file The starting content for a newly created theme file.
 *
 * It says that the theme is based on the renderer's default one and nothing else. So the first sample looks
 * as documents did without a theme, every later difference is something the author did, and the file holds
 * only what they chose. The Design view and the completion in the YAML show which settings there are.
 */
const SEED = `# This theme looks like the default theme, except for what is set below.
# Change it in the Design view, or here.
extends: default
`;

/**
 * The content a newly created theme file starts with.
 *
 * @returns A theme that changes nothing yet.
 */
export function themeSeedContent(): string {
  return SEED;
}
