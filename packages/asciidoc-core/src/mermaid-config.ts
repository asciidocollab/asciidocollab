/**
 * Reads the configuration file of a Mermaid diagram. It belongs to the project, so its authors decide what is
 * in it: it may say what a diagram may say about itself, and nothing that only the application may decide.
 */

/** What a diagram may not set, as in Mermaid, and what would reach the prototype of an object. */
const REFUSED_KEYS: ReadonlySet<string> = new Set([
  'secure',
  'securityLevel',
  'startOnLoad',
  'maxTextSize',
  'maxEdges',
  'suppressErrorRendering',
  'limits',
  'measurer',
  'deterministic',
  'idPrefix',
  'output',
  'linkSchemes',
  'imageLabels',
  '__proto__',
  'constructor',
  'prototype',
]);

/** Markup, a style sheet, an address to load something from, or the escapes that could hide one. */
const UNSAFE_TEXT_RE = /[<>{}\\]|url\s*\(|image-set\s*\(/i;

/**
 * Reads a configuration file.
 *
 * @param text - The content of the file.
 * @returns The settings a diagram may have from it, or `undefined` when it holds no JSON object.
 */
export function readMermaidConfig(text: string): Readonly<Record<string, unknown>> | undefined {
  let config: unknown;
  try {
    config = JSON.parse(text.replace(/^\uFEFF/, ''), (key, value: unknown) =>
      REFUSED_KEYS.has(key) || (typeof value === 'string' && UNSAFE_TEXT_RE.test(value)) ? undefined : value,
    );
  } catch {
    return undefined;
  }
  return typeof config === 'object' && config !== null && !Array.isArray(config) ? { ...config } : undefined;
}
